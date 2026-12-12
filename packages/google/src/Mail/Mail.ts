import { Array, Option, Schema, Struct } from "effect"
import { Time } from "eld"
import * as Wire from "../Wire.ts"

export const Address = Schema.String.pipe(Schema.brand("MailAddressLine"))

export type Address = typeof Address.Type

export const Subject = Schema.String.pipe(Schema.brand("MailSubject"))

export type Subject = typeof Subject.Type

export const Query = Schema.NonEmptyString.pipe(Schema.brand("MailQuery"))

export type Query = typeof Query.Type

export const LabelQuery = Schema.NonEmptyString.pipe(Schema.brand("MailLabelQuery"))

export type LabelQuery = typeof LabelQuery.Type

const Sent = Schema.String.pipe(Schema.brand("MailDate"))

export const Body = Schema.String.pipe(Schema.brand("MailBody"))

export type Body = typeof Body.Type

export const Summary = Schema.Struct({
  id: Wire.MessageId,
  threadId: Wire.ThreadId,
  from: Address,
  to: Address,
  cc: Address,
  subject: Subject,
  date: Sent,
  snippet: Wire.Snippet,
  labels: Schema.Array(Wire.LabelName)
}).annotate({ identifier: "MailSummary" })

export type Summary = typeof Summary.Type

const Inline = Schema.Boolean.pipe(Schema.brand("MailAttachmentInline"))

export const Charset = Schema.NonEmptyString.pipe(Schema.brand("MailCharset"))

export type Charset = typeof Charset.Type

export const Attachment = Schema.Struct({
  id: Wire.PartId,
  filename: Schema.optional(Wire.Filename),
  mimeType: Wire.MimeType,
  size: Wire.ByteSize,
  inline: Inline
}).annotate({ identifier: "MailAttachment" })

export type Attachment = typeof Attachment.Type

export const AttachmentSource = Schema.TaggedUnion({
  Inline: { data: Wire.Encoded },
  External: { attachmentId: Wire.AttachmentId },
  Empty: {}
}).annotate({ identifier: "MailAttachmentSource" })

export type AttachmentSource = typeof AttachmentSource.Type

export const AttachmentPart = Schema.Struct({
  attachment: Attachment,
  source: AttachmentSource,
  charset: Schema.optional(Charset)
}).annotate({ identifier: "MailAttachmentPart" })

export type AttachmentPart = typeof AttachmentPart.Type

export const Full = Summary.mapFields(
  Struct.assign({ body: Body, attachments: Schema.Array(Attachment) })
).annotate({ identifier: "MailFull" })

export type Full = typeof Full.Type

const partHeader = (part: Wire.Part, name: string): Option.Option<string> =>
  Option.map(
    Array.findFirst(part.headers ?? [], (header) => header.name.toLowerCase() === name.toLowerCase()),
    (header) => header.value
  )

const headerIn = (part: Option.Option<Wire.Part>, name: string): string =>
  Option.getOrElse(Option.flatMap(part, (each) => partHeader(each, name)), () => "")

const header = (message: Wire.Message, name: string): string => headerIn(Option.fromNullishOr(message.payload), name)

export const labelNames = (
  known: ReadonlyArray<Wire.Label>,
  ids: ReadonlyArray<Wire.LabelId>
): ReadonlyArray<Wire.LabelName> => {
  const byId = new Map(known.map((each) => [each.id, each.name]))

  return ids.map((id) => byId.get(id) ?? Wire.LabelName.make(id))
}

export const summary = (message: Wire.Message, known: ReadonlyArray<Wire.Label>): Summary => ({
  id: message.id,
  threadId: message.threadId,
  from: Address.make(header(message, "From")),
  to: Address.make(header(message, "To")),
  cc: Address.make(header(message, "Cc")),
  subject: Subject.make(header(message, "Subject")),
  date: Sent.make(header(message, "Date")),
  snippet: message.snippet ?? Wire.Snippet.make(""),
  labels: labelNames(known, message.labelIds ?? [])
})

export const decodeBytes = (data: Wire.Encoded): Uint8Array => Uint8Array.from(Buffer.from(data, "base64url"))

const decoded = (data: Wire.Encoded): string => Buffer.from(data, "base64url").toString("utf8")

const unquote = (value: string): string => value.replace(/\\(.)/g, "$1")

const decodePercent = (value: string): string => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

const parameter = (value: string, name: string): Option.Option<string> => {
  const extended = new RegExp(`(?:^|;)\\s*${name}\\*\\s*=\\s*[^']*'[^']*'([^;\\r\\n]+)`, "i").exec(value)

  if (extended?.[1] !== undefined) {
    const found = decodePercent(extended[1].trim())

    if (found !== "") return Option.some(found)
  }

  const standard = new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*(?:"((?:\\\\.|[^"\\\\])*)"|([^;\\r\\n]+))`, "i").exec(value)
  const raw = standard?.[1] !== undefined ? unquote(standard[1]) : standard?.[2]
  const found = raw?.trim() ?? ""

  return found === "" ? Option.none() : Option.some(found)
}

const mimeTypeOf = (part: Wire.Part): Wire.MimeType => {
  if (part.mimeType !== undefined && part.mimeType !== "") return part.mimeType

  const fromHeader = Option.flatMap(partHeader(part, "Content-Type"), (value) => {
    const media = (value.split(";")[0] ?? "").trim()

    return media === "" ? Option.none() : Option.some(Wire.MimeType.make(media))
  })

  return Option.getOrElse(fromHeader, () => Wire.MimeType.make("application/octet-stream"))
}

const baseMime = (mime: Wire.MimeType): string => (mime.split(";")[0] ?? "").trim().toLowerCase()

const dispositionOf = (part: Wire.Part): Option.Option<"attachment" | "inline"> =>
  Option.flatMap(partHeader(part, "Content-Disposition"), (value) => {
    const kind = (value.split(";")[0] ?? "").trim().toLowerCase()

    return kind === "attachment" || kind === "inline" ? Option.some(kind) : Option.none()
  })

const filenameOf = (part: Wire.Part): Option.Option<Wire.Filename> => {
  const direct = (part.filename ?? "").trim()

  if (direct !== "") return Option.some(Wire.Filename.make(direct))

  const fromDisposition = Option.flatMap(
    partHeader(part, "Content-Disposition"),
    (value) => parameter(value, "filename")
  )

  const fromType = Option.flatMap(partHeader(part, "Content-Type"), (value) => parameter(value, "name"))

  return Option.map(Option.orElse(fromDisposition, () => fromType), Wire.Filename.make)
}

const charsetOf = (part: Wire.Part): Option.Option<Charset> =>
  Option.flatMap(partHeader(part, "Content-Type"), (value) => Option.map(parameter(value, "charset"), Charset.make))

const isAttachmentPart = (part: Wire.Part): boolean => {
  const mime = baseMime(mimeTypeOf(part))

  if (mime.startsWith("multipart/")) return false

  if ((part.parts?.length ?? 0) > 0 && part.body?.attachmentId === undefined && part.body?.data === undefined) {
    return false
  }

  if (part.body?.attachmentId !== undefined) return true

  if (Option.isSome(filenameOf(part))) return true

  if (Option.exists(dispositionOf(part), (each) => each === "attachment")) return true

  return part.body?.data !== undefined && mime !== "text/plain" && mime !== "text/html"
}

const isInline = (part: Wire.Part): typeof Inline.Type =>
  Option.match(dispositionOf(part), {
    onSome: (each) => Inline.make(each === "inline"),
    onNone: () => Inline.make(Option.isSome(partHeader(part, "Content-ID")))
  })

const sourceOf = (part: Wire.Part): AttachmentSource => {
  if (part.body?.attachmentId !== undefined) {
    return AttachmentSource.cases.External.make({ attachmentId: part.body.attachmentId })
  }

  if (part.body?.data !== undefined) {
    return AttachmentSource.cases.Inline.make({ data: part.body.data })
  }

  return AttachmentSource.cases.Empty.make({})
}

const sizeOf = (part: Wire.Part): Wire.ByteSize => {
  if (part.body?.size !== undefined) return part.body.size

  if (part.body?.data !== undefined) return Wire.ByteSize.make(Buffer.from(part.body.data, "base64url").byteLength)

  return Wire.ByteSize.make(0)
}

const collectAttachments = (part: Wire.Part, path: Option.Option<string>): ReadonlyArray<AttachmentPart> => {
  const id = part.partId !== undefined && part.partId !== ""
    ? part.partId
    : Wire.PartId.make(Option.getOrElse(path, () => "0"))

  const children = (part.parts ?? []).flatMap((child, index) =>
    collectAttachments(
      child,
      Option.some(Option.match(path, { onNone: () => String(index), onSome: (prefix) => `${prefix}.${index}` }))
    )
  )

  if (!isAttachmentPart(part)) return children

  const current: AttachmentPart = {
    attachment: {
      id,
      filename: Option.getOrUndefined(filenameOf(part)),
      mimeType: mimeTypeOf(part),
      size: sizeOf(part),
      inline: isInline(part)
    },
    source: sourceOf(part),
    charset: Option.getOrUndefined(charsetOf(part))
  }

  return [current, ...children]
}

const attachmentParts = (message: Wire.Message): ReadonlyArray<AttachmentPart> =>
  Option.match(Option.fromNullishOr(message.payload), {
    onNone: () => [],
    onSome: (payload) => collectAttachments(payload, Option.none())
  })

export const attachments = (message: Wire.Message): ReadonlyArray<Attachment> =>
  attachmentParts(message).map((each) => each.attachment)

export const attachmentPart = (message: Wire.Message, id: Wire.PartId): Option.Option<AttachmentPart> =>
  Array.findFirst(attachmentParts(message), (each) => each.attachment.id === id)

const bodyParts = (part: Wire.Part): ReadonlyArray<Wire.Part> => {
  const descend = part.mimeType === undefined || baseMime(mimeTypeOf(part)).startsWith("multipart/")

  return descend ? [part, ...(part.parts ?? []).flatMap(bodyParts)] : [part]
}

const ofType = (part: Wire.Part, type: string): Option.Option<string> =>
  Array.findFirst(
    bodyParts(part),
    (each) => baseMime(mimeTypeOf(each)) === type && !isAttachmentPart(each) && each.body?.data !== undefined
  ).pipe(Option.flatMap((each) => Option.map(Option.fromNullishOr(each.body?.data), decoded)))

const plain = (html: string): string =>
  html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim()

export const body = (message: Wire.Message): Body =>
  Body.make(
    Option.match(Option.fromNullishOr(message.payload), {
      onNone: () => "",
      onSome: (payload) =>
        Option.getOrElse(ofType(payload, "text/plain"), () =>
          Option.getOrElse(Option.map(ofType(payload, "text/html"), plain), () => ""))
    })
  )

export const full = (message: Wire.Message, known: ReadonlyArray<Wire.Label>): Full => ({
  ...summary(message, known),
  body: body(message),
  attachments: attachments(message)
})

export const MessageIdHeader = Schema.String.pipe(Schema.brand("MailMessageIdHeader"))

export const ReferencesHeader = Schema.String.pipe(Schema.brand("MailReferencesHeader"))

export const Draft = Schema.Struct({
  to: Schema.Array(Address),
  cc: Schema.Array(Address),
  bcc: Schema.Array(Address),
  subject: Subject,
  body: Body,
  inReplyTo: Schema.optional(MessageIdHeader),
  references: Schema.optional(ReferencesHeader)
}).annotate({ identifier: "MailDraft" })

export type Draft = typeof Draft.Type

export const address = (line: string) => Address.make(line)

export const subject = (line: string) => Subject.make(line)

const encodedWord = (text: string): string =>
  /^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text, "utf8").toString("base64")}?=`

const wrapped = (text: string): string => (text.match(/.{1,76}/g) ?? []).join("\r\n")

export const compose = (draft: Draft): string => {
  const headers = [
    ...(draft.to.length > 0 ? [`To: ${draft.to.join(", ")}`] : []),
    ...(draft.cc.length > 0 ? [`Cc: ${draft.cc.join(", ")}`] : []),
    ...(draft.bcc.length > 0 ? [`Bcc: ${draft.bcc.join(", ")}`] : []),
    `Subject: ${encodedWord(draft.subject)}`,
    ...(draft.inReplyTo === undefined ? [] : [`In-Reply-To: ${draft.inReplyTo}`]),
    ...(draft.references === undefined ? [] : [`References: ${draft.references}`]),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64"
  ]

  const raw = `${headers.join("\r\n")}\r\n\r\n${wrapped(Buffer.from(draft.body, "utf8").toString("base64"))}\r\n`

  return Buffer.from(raw, "utf8").toString("base64url")
}

export const replySubject = (original: string): string => /^re:/i.test(original) ? original : `Re: ${original}`

export const replyDraft = (
  original: Wire.Message,
  content: Body,
  to: ReadonlyArray<Address>,
  cc: ReadonlyArray<Address>,
  bcc: ReadonlyArray<Address>
): Draft => {
  const messageHeader = header(original, "Message-ID")
  const references = [header(original, "References"), messageHeader].filter((each) => each !== "").join(" ")

  return {
    to: to.length > 0 ? to : [address(header(original, "Reply-To") || header(original, "From"))],
    cc,
    bcc,
    subject: subject(replySubject(header(original, "Subject"))),
    body: content,
    inReplyTo: messageHeader === "" ? undefined : MessageIdHeader.make(messageHeader),
    references: references === "" ? undefined : ReferencesHeader.make(references)
  }
}

export const resolveLabel = (
  known: ReadonlyArray<Wire.Label>,
  query: LabelQuery
): Option.Option<Wire.LabelId> =>
  Option.map(
    Array.findFirst(
      known,
      (each) => String(each.id) === String(query) || each.name.toLowerCase() === query.toLowerCase()
    ),
    (each) => each.id
  )

export const added = (records: ReadonlyArray<Wire.HistoryRecord>, label: Wire.LabelId) =>
  Array.dedupeWith(
    records.flatMap((record) =>
      (record.messagesAdded ?? []).flatMap(({ message }) =>
        (message.labelIds ?? []).includes(label) ? [{ id: message.id, threadId: message.threadId }] : []
      )
    ),
    (a, b) => a.id === b.id
  )

export const labelChanges = (add: ReadonlyArray<Wire.LabelId>, remove: ReadonlyArray<Wire.LabelId>) => {
  const adding = Array.dedupe(add)
  const keep = new Set(adding)

  return { add: adding, remove: Array.dedupe(remove).filter((id) => !keep.has(id)) }
}

export const receivedAt = (message: Wire.Message): Option.Option<Time.EpochMillis> =>
  Option.fromNullishOr(message.internalDate).pipe(
    Option.map(Number),
    Option.filter((value) => Number.isSafeInteger(value)),
    Option.map(Time.EpochMillis.make)
  )

export const clampedAt = (received: Option.Option<Time.EpochMillis>, now: Time.EpochMillis): Time.EpochMillis =>
  Option.match(received, {
    onNone: () => now,
    onSome: (at) => Time.EpochMillis.make(Math.min(at, now))
  })
