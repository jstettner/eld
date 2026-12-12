import { Effect, Option, Path, Schema } from "effect"
import * as Paths from "eld/Paths"
import type * as Attachment from "../Attachment.ts"
import * as Client from "../Client.ts"
import * as Wire from "../Wire.ts"
import * as Mail from "./Mail.ts"
import * as Operations from "./Operations.ts"

const Destination = Schema.NonEmptyString.pipe(Schema.brand("AttachmentDestination"))

const SearchCall = Schema.Struct({
  query: Mail.Query,
  max: Schema.optionalKey(Client.Max)
}).annotate({ identifier: "MailSearchCall" })

const GetCall = Schema.Struct({
  id: Wire.MessageId
}).annotate({ identifier: "MailGetCall" })

const ThreadCall = Schema.Struct({
  id: Wire.ThreadId
}).annotate({ identifier: "MailThreadCall" })

const AttachmentCall = Schema.Struct({
  id: Wire.MessageId,
  part: Wire.PartId,
  out: Schema.optionalKey(Destination)
}).annotate({ identifier: "MailAttachmentCall" })

const SendCall = Schema.Struct({
  to: Schema.NonEmptyArray(Mail.Address),
  subject: Mail.Subject,
  body: Mail.Body,
  cc: Schema.optionalKey(Schema.Array(Mail.Address)),
  bcc: Schema.optionalKey(Schema.Array(Mail.Address))
}).annotate({ identifier: "MailSendCall" })

const ReplyCall = Schema.Struct({
  id: Wire.MessageId,
  body: Mail.Body,
  to: Schema.optionalKey(Schema.Array(Mail.Address)),
  cc: Schema.optionalKey(Schema.Array(Mail.Address)),
  bcc: Schema.optionalKey(Schema.Array(Mail.Address))
}).annotate({ identifier: "MailReplyCall" })

const LabelCall = Schema.Struct({
  id: Wire.MessageId,
  add: Schema.optionalKey(Schema.Array(Mail.LabelQuery)),
  remove: Schema.optionalKey(Schema.Array(Mail.LabelQuery))
}).annotate({ identifier: "MailLabelCall" })

const decodeSearch = Schema.decodeUnknownEffect(SearchCall)

const decodeGet = Schema.decodeUnknownEffect(GetCall)

const decodeThread = Schema.decodeUnknownEffect(ThreadCall)

const decodeAttachment = Schema.decodeUnknownEffect(AttachmentCall)

const decodeSend = Schema.decodeUnknownEffect(SendCall)

const decodeReply = Schema.decodeUnknownEffect(ReplyCall)

const decodeLabel = Schema.decodeUnknownEffect(LabelCall)

const invalid = (error: Schema.SchemaError) => Operations.refuse(error.message)

const format = (
  value:
    | ReadonlyArray<Mail.Summary>
    | Mail.Full
    | ReadonlyArray<Mail.Full>
    | Attachment.Read
    | ReadonlyArray<Wire.Label>
    | { readonly action: string; readonly id: Wire.MessageId; readonly threadId: Wire.ThreadId }
    | { readonly id: Wire.MessageId; readonly labels: ReadonlyArray<Wire.LabelName> }
) => JSON.stringify(value, null, 2)

export const search = Effect.fn("MailTools.search")(function*(input: unknown) {
  const call = yield* decodeSearch(input).pipe(Effect.catch(invalid))

  return format(yield* Operations.search(call.query, call.max ?? Client.max(20)))
})

export const get = Effect.fn("MailTools.get")(function*(input: unknown) {
  const call = yield* decodeGet(input).pipe(Effect.catch(invalid))

  return format(yield* Operations.get(call.id))
})

export const thread = Effect.fn("MailTools.thread")(function*(input: unknown) {
  const call = yield* decodeThread(input).pipe(Effect.catch(invalid))

  return format(yield* Operations.thread(call.id))
})

export const attachment = Effect.fn("MailTools.attachment")(function*(cwd: Paths.Directory, input: unknown) {
  const call = yield* decodeAttachment(input).pipe(Effect.catch(invalid))
  const path = yield* Path.Path
  const target = Option.map(Option.fromNullishOr(call.out), (each) => Paths.File.make(path.resolve(cwd, each)))

  return format(yield* Operations.attachment(call.id, call.part, target))
})

export const send = Effect.fn("MailTools.send")(function*(input: unknown) {
  const call = yield* decodeSend(input).pipe(Effect.catch(invalid))

  return format(
    yield* Operations.send({
      to: call.to,
      cc: call.cc ?? [],
      bcc: call.bcc ?? [],
      subject: call.subject,
      body: call.body
    })
  )
})

export const reply = Effect.fn("MailTools.reply")(function*(input: unknown) {
  const call = yield* decodeReply(input).pipe(Effect.catch(invalid))

  return format(yield* Operations.reply(call.id, call.body, call.to ?? [], call.cc ?? [], call.bcc ?? []))
})

export const labels = Effect.fn("MailTools.labels")(function*() {
  return format(yield* Operations.labels())
})

export const label = Effect.fn("MailTools.label")(function*(input: unknown) {
  const call = yield* decodeLabel(input).pipe(Effect.catch(invalid))

  return format(yield* Operations.label(call.id, call.add ?? [], call.remove ?? []))
})
