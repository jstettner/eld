import { Array, Option, Record, Result, Schema } from "effect"
import { Settings, Thread } from "eld"
import * as Command from "eld/Thread/Command"
import { Handle } from "./Config.ts"
import type * as Config from "./Config.ts"
import * as Wire from "./Wire.ts"

const reasons = {
  notNew: "not a new message",
  fromEld: "sent by eld",
  reaction: "a reaction eld doesn't pass on",
  groupReaction: "a reaction in a group chat",
  noText: "no text",
  noChat: "no chat",
  groupNotTrusted: "a group chat with untrusted participants",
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
}).annotate({ identifier: "InboundSaid" })

export type Said = typeof Said.Type

export const Decision = Schema.TaggedUnion({
  Ignore: { why: Why },
  Direct: { chat: Wire.ChatGuid, thread: Thread.Name, sender: Handle, said: Said },
  Group: { chat: Wire.ChatGuid, sender: Handle, said: Said }
}).annotate({ identifier: "InboundDecision" })

export type Decision = typeof Decision.Type

const IsCommand = Schema.Boolean.pipe(Schema.brand("IsCommand"))

export const GroupDecision = Schema.TaggedUnion({
  Ignore: { why: Why },
  Hear: { thread: Thread.Name, text: Thread.Text },
  Answer: {
    chat: Wire.ChatGuid,
    thread: Thread.Name,
    sender: Handle,
    recipients: Schema.NonEmptyArray(Handle),
    members: Schema.Array(Settings.PersonName),
    said: Said,
    commands: Thread.Commands,
    command: IsCommand
  }
}).annotate({ identifier: "InboundGroupDecision" })

export type GroupDecision = typeof GroupDecision.Type

export const describe = (why: Why): string => reasons[why]

const ignore = (why: Why) => Decision.cases.Ignore.make({ why })

const ignoreGroup = (why: Why) => GroupDecision.cases.Ignore.make({ why })

const decodeHandle = Schema.decodeUnknownOption(Handle)

const decodeReaction = Schema.decodeUnknownOption(Reaction)

const decodeMimeType = Schema.decodeUnknownOption(Thread.MimeType)

const MAX_IMAGE_BYTES = 25 * 1024 * 1024

const MENTION = /\beld\b/i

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

const personName = (handle: Config.Handle, people: Config.Config["people"]): Settings.PersonName =>
  Option.getOrElse(Record.get(people, handle), () => Settings.PersonName.make(handle))

const groupThread = (participants: ReadonlyArray<Config.Handle>, config: Config.Config): Thread.Name => {
  const names = participants
    .flatMap((each) => (each === config.owner ? [] : [Thread.nameOf(personName(each, config.people).toLowerCase())]))
    .toSorted()

  return Thread.nameOf(names.join("-"))
}

const mentioned = (said: Said): boolean =>
  Said.match(said, {
    Text: ({ text }) => text !== undefined && MENTION.test(text),
    Reply: ({ text }) => text !== undefined && MENTION.test(text),
    Reaction: () => false
  })

const isSlashCommand = (said: Said): boolean =>
  Said.match(said, {
    Text: ({ text, images }) => images.length === 0 && text !== undefined && Option.isSome(Command.parse(text)),
    Reply: () => false,
    Reaction: () => false
  })

const participantsOf = (chat: Wire.Chat): Option.Option<ReadonlyArray<Config.Handle>> =>
  Option.flatMap(
    Option.fromNullishOr(chat.participants),
    (participants) => Option.map(Option.all(participants.map((each) => decodeHandle(each.address))), Array.dedupe)
  )

const checkParticipants = (
  participants: ReadonlyArray<Config.Handle>,
  config: Config.Config
): Option.Option<readonly [Config.Handle, ...Array<Config.Handle>]> => {
  const unique = Array.dedupe(participants)
  const [first, second, ...rest] = unique

  if (first === undefined || second === undefined) return Option.none()

  if (!unique.includes(config.owner)) return Option.none()

  if (!unique.every((each) => each === config.owner || config.trusted.includes(each))) return Option.none()

  return Option.some([first, second, ...rest])
}

export const trustedParticipants = (
  chat: Wire.Chat,
  config: Config.Config
): Option.Option<readonly [Config.Handle, ...Array<Config.Handle>]> =>
  Option.flatMap(participantsOf(chat), (participants) => checkParticipants(participants, config))

export const decide = (
  type: typeof Wire.EventType.Type,
  message: Option.Option<Wire.Message>,
  config: Config.Config
): Decision => {
  if (type !== "new-message" || Option.isNone(message)) return ignore("notNew")

  const { isFromMe, chats, handle } = message.value

  if (isFromMe) return ignore("fromEld")

  const said = saidOf(message.value)

  if (Result.isFailure(said)) return ignore(said.failure)

  const chat = chats?.[0]?.guid

  if (chat === undefined) return ignore("noChat")

  const sender = Option.flatMap(Option.fromNullishOr(handle?.address), decodeHandle)

  if (Option.isNone(sender)) return ignore("notAllowed")

  if (isGroup(chat)) {
    if (sender.value !== config.owner && !config.trusted.includes(sender.value)) return ignore("notAllowed")

    if (config.trusted.length === 0) return ignore("groupNotTrusted")

    if (Said.guards.Reaction(said.success)) return ignore("groupReaction")

    return Decision.cases.Group.make({
      chat,
      sender: sender.value,
      said: said.success
    })
  }

  if (!config.allow.includes(sender.value)) return ignore("notAllowed")

  return Decision.cases.Direct.make({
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

const quoted = (message: Wire.Message, whoseOf: (message: Wire.Message) => string): Option.Option<string> => {
  const whose = whoseOf(message)
  const body = cleanBody(Option.fromNullishOr(message.text))

  if (body !== "") {
    const shown = body.length > QUOTE ? `${body.slice(0, QUOTE).trimEnd()}…` : body

    return Option.some(`${whose} message “${shown}”`)
  }

  const images = imageAttachments(message).length

  if (images > 0) return Option.some(`${whose} ${images === 1 ? "image" : `${images} images`}`)

  return Option.none()
}

const directWhose = (message: Wire.Message): string => (message.isFromMe ? "your" : "their")

const groupWhose = (people: Config.Config["people"]) => (message: Wire.Message): string => {
  if (message.isFromMe) return "your"

  return Option.match(Option.flatMap(Option.fromNullishOr(message.handle?.address), decodeHandle), {
    onNone: () => "their",
    onSome: (handle) => `${personName(handle, people)}'s`
  })
}

const referenceTo = (to: Option.Option<Wire.Message>, whoseOf: (message: Wire.Message) => string): string =>
  Option.getOrElse(Option.flatMap(to, (item) => quoted(item, whoseOf)), () => "an earlier message")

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

const heardBody = (caption: Option.Option<Thread.Text>, images: number): Thread.Text =>
  Option.match(caption, {
    onSome: (text) =>
      images === 0 ? text : Thread.Text.make(`${text} [${images === 1 ? "1 image" : `${images} images`}]`),
    onNone: () => Thread.Text.make(`[Sent ${images === 1 ? "an image" : `${images} images`}]`)
  })

const heardText = (
  said: Said,
  sender: Config.Handle,
  to: Option.Option<Wire.Message>,
  people: Config.Config["people"]
): Thread.Text => {
  const speaker = personName(sender, people)

  return Said.match(said, {
    Text: ({ text, images }) =>
      Thread.Text.make(`[${speaker}] ${heardBody(Option.fromNullishOr(text), images.length)}`),
    Reply: ({ text, images }) =>
      Thread.Text.make(
        `[${speaker} replying to ${referenceTo(to, groupWhose(people))}]\n\n${
          heardBody(Option.fromNullishOr(text), images.length)
        }`
      ),
    Reaction: ({ reaction }) =>
      Thread.Text.make(`[${speaker} ${reactions[reaction]} ${referenceTo(to, groupWhose(people))}]`)
  })
}

export const groupDecide = (
  candidate: typeof Decision.cases.Group.Type,
  participants: ReadonlyArray<Config.Handle>,
  to: Option.Option<Wire.Message>,
  config: Config.Config
): GroupDecision => {
  if (candidate.sender !== config.owner && !config.trusted.includes(candidate.sender)) return ignoreGroup("notAllowed")

  const recipients = checkParticipants(participants, config)

  if (Option.isNone(recipients)) return ignoreGroup("groupNotTrusted")

  if (Said.guards.Reaction(candidate.said)) return ignoreGroup("groupReaction")

  const thread = groupThread(recipients.value, config)
  const members = recipients.value.map((each) => personName(each, config.people))
  const commands: Thread.Commands = candidate.sender === config.owner ? "allowed" : "denied"
  const command = commands === "allowed" && isSlashCommand(candidate.said)
  const repliedToEld = Said.guards.Reply(candidate.said) && Option.isSome(to) && to.value.isFromMe
  const wake = mentioned(candidate.said) || repliedToEld || command

  if (!wake) {
    return GroupDecision.cases.Hear.make({
      thread,
      text: heardText(candidate.said, candidate.sender, to, config.people)
    })
  }

  return GroupDecision.cases.Answer.make({
    chat: candidate.chat,
    thread,
    sender: candidate.sender,
    recipients: recipients.value,
    members,
    said: candidate.said,
    commands,
    command: IsCommand.make(command)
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
        `[Replying to ${referenceTo(to, directWhose)}]\n\n${
          bodyText(Option.fromNullishOr(text), downloaded.length, images.length)
        }`
      ),
      images: downloaded
    }),
    Reaction: ({ reaction }) => ({
      text: Thread.Text.make(`[They ${reactions[reaction]} ${referenceTo(to, directWhose)}]`),
      images: []
    })
  })

export const groupMessage = (
  said: Said,
  sender: Config.Handle,
  to: Option.Option<Wire.Message>,
  downloaded: ReadonlyArray<Thread.Image>,
  people: Config.Config["people"],
  commands: Thread.Commands
): Thread.Message => {
  const speaker = personName(sender, people)

  return Said.match(said, {
    Text: ({ text, images }) => ({
      text: commands === "allowed" && isSlashCommand(said) && text !== undefined
        ? text
        : Thread.Text.make(
          `[${speaker}] ${bodyText(Option.fromNullishOr(text), downloaded.length, images.length)}`
        ),
      images: downloaded
    }),
    Reply: ({ text, images }) => ({
      text: Thread.Text.make(
        `[${speaker} replying to ${referenceTo(to, groupWhose(people))}]\n\n${
          bodyText(Option.fromNullishOr(text), downloaded.length, images.length)
        }`
      ),
      images: downloaded
    }),
    Reaction: ({ reaction }) => ({
      text: Thread.Text.make(`[${speaker} ${reactions[reaction]} ${referenceTo(to, groupWhose(people))}]`),
      images: []
    })
  })
}
