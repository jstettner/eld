import { Option, Record, Result, Schema } from "effect"
import { Thread } from "eld"
import { Handle } from "./Config.ts"
import type * as Config from "./Config.ts"
import * as Wire from "./Wire.ts"

const reasons = {
  notNew: "not a new message",
  fromEld: "sent by eld",
  reaction: "a reaction eld doesn't pass on",
  noText: "no text",
  noChat: "no chat",
  group: "a group chat",
  notAllowed: "a sender not on the allowlist"
}

const Why = Schema.Literals(Record.keys(reasons))

type Why = typeof Why.Type

const reactions = {
  love: "loved",
  like: "liked",
  dislike: "disliked",
  laugh: "laughed at",
  emphasize: "emphasized",
  question: "questioned"
}

const Reaction = Schema.Literals(Record.keys(reactions))

export const Said = Schema.TaggedUnion({
  Text: { text: Schema.optional(Thread.Text), images: Schema.Array(Wire.Attachment) },
  Reply: { text: Schema.optional(Thread.Text), images: Schema.Array(Wire.Attachment), to: Wire.MessageGuid },
  Reaction: { reaction: Reaction, to: Wire.MessageGuid }
})

export type Said = typeof Said.Type

export const Decision = Schema.TaggedUnion({
  Ignore: { why: Why },
  Answer: { chat: Wire.ChatGuid, thread: Thread.Name, sender: Handle, said: Said }
})

export type Decision = typeof Decision.Type

export const describe = (why: Why): string => reasons[why]

const ignore = (why: Why) => Decision.cases.Ignore.make({ why })

const decodeHandle = Schema.decodeUnknownOption(Handle)

const decodeReaction = Schema.decodeUnknownOption(Reaction)

const decodeMimeType = Schema.decodeUnknownOption(Thread.MimeType)

const MAX_IMAGE_BYTES = 25 * 1024 * 1024

const parseMimeType = (raw: string): Option.Option<Thread.MimeType> =>
  decodeMimeType((raw.split(";")[0] ?? "").trim().toLowerCase())

const utiMimeTypes: Readonly<Record<string, Thread.MimeType>> = {
  "public.jpeg": Thread.MimeType.make("image/jpeg"),
  "public.png": Thread.MimeType.make("image/png"),
  "public.heic": Thread.MimeType.make("image/heic"),
  "public.heif": Thread.MimeType.make("image/heif"),
  "public.tiff": Thread.MimeType.make("image/tiff"),
  "com.compuserve.gif": Thread.MimeType.make("image/gif"),
  "org.webmproject.webp": Thread.MimeType.make("image/webp")
}

const extensionMimeTypes: Readonly<Record<string, Thread.MimeType>> = {
  jpg: Thread.MimeType.make("image/jpeg"),
  jpeg: Thread.MimeType.make("image/jpeg"),
  png: Thread.MimeType.make("image/png"),
  heic: Thread.MimeType.make("image/heic"),
  heif: Thread.MimeType.make("image/heif"),
  gif: Thread.MimeType.make("image/gif"),
  webp: Thread.MimeType.make("image/webp"),
  tif: Thread.MimeType.make("image/tiff"),
  tiff: Thread.MimeType.make("image/tiff")
}

const extensionOf = (name: string): Option.Option<string> => {
  const dot = name.lastIndexOf(".")

  return dot <= 0 || dot === name.length - 1 ? Option.none() : Option.some(name.slice(dot + 1).toLowerCase())
}

const imageMimeType = (attachment: Wire.Attachment): Option.Option<Thread.MimeType> =>
  Option.firstSomeOf([
    Option.flatMap(Option.fromNullishOr(attachment.mimeType), parseMimeType),
    Option.flatMap(Option.fromNullishOr(attachment.uti), (uti) => Record.get(utiMimeTypes, uti.toLowerCase())),
    Option.flatMap(
      Option.flatMap(Option.fromNullishOr(attachment.transferName), extensionOf),
      (ext) => Record.get(extensionMimeTypes, ext)
    )
  ])

const isImage = (attachment: Wire.Attachment): boolean =>
  attachment.hideAttachment !== true && attachment.isSticker !== true && Option.isSome(imageMimeType(attachment))

const imageAttachments = (message: Wire.Message): ReadonlyArray<Wire.Attachment> =>
  (message.attachments ?? []).filter(isImage)

export const withinLimit = (attachment: Wire.Attachment): boolean =>
  attachment.totalBytes === undefined || attachment.totalBytes === null || attachment.totalBytes <= MAX_IMAGE_BYTES

export const decodeImage = (
  bytes: Uint8Array,
  contentType: Option.Option<Wire.MimeType>,
  attachment: Wire.Attachment
): Option.Option<Thread.Image> => {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) return Option.none()

  return Option.map(
    Option.orElse(Option.flatMap(contentType, parseMimeType), () => imageMimeType(attachment)),
    (mimeType) => ({
      data: Thread.ImageData.make(Buffer.from(bytes).toString("base64")),
      mimeType
    })
  )
}

const cleanBody = (raw: Option.Option<string>): string => Option.getOrElse(raw, () => "").replace(/\ufffc/g, "").trim()

const isGroup = (chat: Wire.ChatGuid): boolean => chat.includes(";+;")

const saidOf = (message: Wire.Message): Result.Result<Said, Why> => {
  if (message.associatedMessageType !== undefined && message.associatedMessageType !== null) {
    const reaction = decodeReaction(message.associatedMessageType)
    const associated = Option.fromNullishOr(message.associatedMessageGuid)

    if (Option.isNone(reaction) || Option.isNone(associated)) return Result.fail("reaction")

    return Result.succeed(Said.cases.Reaction.make({ reaction: reaction.value, to: Wire.target(associated.value) }))
  }

  const body = cleanBody(Option.fromNullishOr(message.text))
  const images = imageAttachments(message)

  if (body === "" && images.length === 0) return Result.fail("noText")

  const text = body === "" ? undefined : Thread.Text.make(body)

  return Result.succeed(
    Option.match(Option.fromNullishOr(message.threadOriginatorGuid), {
      onNone: () => Said.cases.Text.make({ text, images }),
      onSome: (to) => Said.cases.Reply.make({ text, images, to })
    })
  )
}

export const decide = (
  type: typeof Wire.EventType.Type,
  message: Option.Option<Wire.Message>,
  allow: ReadonlyArray<Config.Handle>
): Decision => {
  if (type !== "new-message" || Option.isNone(message)) return ignore("notNew")

  const { isFromMe, chats, handle } = message.value

  if (isFromMe) return ignore("fromEld")

  const said = saidOf(message.value)

  if (Result.isFailure(said)) return ignore(said.failure)

  const chat = chats?.[0]?.guid

  if (chat === undefined) return ignore("noChat")

  if (isGroup(chat)) return ignore("group")

  const sender = Option.flatMap(Option.fromNullishOr(handle?.address), (address) => decodeHandle(address.toLowerCase()))

  if (Option.isNone(sender) || !allow.includes(sender.value)) return ignore("notAllowed")

  return Decision.cases.Answer.make({
    chat,
    thread: Thread.nameOf(sender.value),
    sender: sender.value,
    said: said.success
  })
}

export const original = (said: Said): Option.Option<Wire.MessageGuid> =>
  Said.match(said, {
    Text: () => Option.none(),
    Reply: ({ to }) => Option.some(to),
    Reaction: ({ to }) => Option.some(to)
  })

export const attachments = (said: Said): ReadonlyArray<Wire.Attachment> =>
  Said.match(said, {
    Text: ({ images }) => images,
    Reply: ({ images }) => images,
    Reaction: () => []
  })

const QUOTE = 280

const quoted = (message: Wire.Message): Option.Option<string> => {
  const whose = message.isFromMe ? "your" : "their"
  const body = cleanBody(Option.fromNullishOr(message.text))

  if (body !== "") {
    const shown = body.length > QUOTE ? `${body.slice(0, QUOTE).trimEnd()}…` : body

    return Option.some(`${whose} message “${shown}”`)
  }

  const images = imageAttachments(message).length

  if (images > 0) return Option.some(`${whose} ${images === 1 ? "image" : `${images} images`}`)

  return Option.none()
}

const referenceTo = (to: Option.Option<Wire.Message>): string =>
  Option.getOrElse(Option.flatMap(to, quoted), () => "an earlier message")

const bodyText = (caption: Option.Option<Thread.Text>, downloaded: number, expected: number): Thread.Text => {
  const missed = Math.max(0, expected - downloaded)

  return Option.match(caption, {
    onSome: (text) =>
      missed === 0
        ? text
        : Thread.Text.make(
          `${text}\n\n[${missed === 1 ? "An attached image" : `${missed} attached images`} couldn't be downloaded]`
        ),
    onNone: () => {
      if (downloaded === 0) {
        return Thread.Text.make(
          `[They sent ${missed === 1 ? "an image" : `${missed} images`}, but eld couldn't download ${
            missed === 1 ? "it" : "them"
          }]`
        )
      }

      if (missed === 0) {
        return Thread.Text.make(`[Sent ${downloaded === 1 ? "an image" : `${downloaded} images`}]`)
      }

      return Thread.Text.make(
        `[Sent ${downloaded === 1 ? "1 image" : `${downloaded} images`}; ${
          missed === 1 ? "1 other image" : `${missed} other images`
        } couldn't be downloaded]`
      )
    }
  })
}

export const message = (
  said: Said,
  to: Option.Option<Wire.Message>,
  downloaded: ReadonlyArray<Thread.Image>
): Thread.Message =>
  Said.match(said, {
    Text: ({ text, images }) => ({
      text: bodyText(Option.fromNullishOr(text), downloaded.length, images.length),
      images: downloaded
    }),
    Reply: ({ text, images }) => ({
      text: Thread.Text.make(
        `[Replying to ${referenceTo(to)}]\n\n${bodyText(Option.fromNullishOr(text), downloaded.length, images.length)}`
      ),
      images: downloaded
    }),
    Reaction: ({ reaction }) => ({
      text: Thread.Text.make(`[They ${reactions[reaction]} ${referenceTo(to)}]`),
      images: []
    })
  })
