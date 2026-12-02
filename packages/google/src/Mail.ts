import { Array, Option, Schema } from "effect"
import { Time } from "eld"
import * as Wire from "./Wire.ts"

const Address = Schema.String.pipe(Schema.brand("MailAddressLine"))

const Subject = Schema.String.pipe(Schema.brand("MailSubject"))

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
  snippet: Schema.String.pipe(Schema.brand("MailSnippetText")),
  labels: Schema.Array(Wire.LabelId)
}).annotate({ identifier: "MailSummary" })

export type Summary = typeof Summary.Type

export const Full = Schema.Struct({ ...Summary.fields, body: Body }).annotate({ identifier: "MailFull" })

export type Full = typeof Full.Type

const headerIn = (part: Option.Option<Wire.Part>, name: string): string =>
  Option.getOrElse(
    Option.flatMap(
      part,
      (each) =>
        Option.map(
          Array.findFirst(each.headers ?? [], (header) => header.name.toLowerCase() === name.toLowerCase()),
          (header) => header.value
        )
    ),
    () => ""
  )

export const header = (message: Wire.Message, name: string): string =>
  headerIn(Option.fromNullishOr(message.payload), name)

export const summary = (message: Wire.Message): Summary => ({
  id: message.id,
  threadId: message.threadId,
  from: Address.make(header(message, "From")),
  to: Address.make(header(message, "To")),
  cc: Address.make(header(message, "Cc")),
  subject: Subject.make(header(message, "Subject")),
  date: Sent.make(header(message, "Date")),
  snippet: Summary.fields.snippet.make(message.snippet ?? ""),
  labels: message.labelIds ?? []
})

const decoded = (data: string): string => Buffer.from(data, "base64url").toString("utf8")

const parts = (part: Wire.Part): ReadonlyArray<Wire.Part> => [part, ...(part.parts ?? []).flatMap(parts)]

const ofType = (part: Wire.Part, type: string): Option.Option<string> =>
  Array.findFirst(
    parts(part),
    (each) => each.mimeType === type && (each.filename ?? "") === "" && each.body?.data !== undefined
  ).pipe(Option.map((each) => decoded(each.body?.data ?? "")))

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

export const full = (message: Wire.Message): Full => ({ ...summary(message), body: body(message) })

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
