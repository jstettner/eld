import { Effect, Option, Schema } from "effect"
import type * as Paths from "eld/Paths"
import * as Attachment from "../Attachment.ts"
import * as Client from "../Client.ts"
import * as Wire from "../Wire.ts"
import * as Mail from "./Mail.ts"

const Issue = Schema.String.pipe(Schema.brand("MailIssue"))

class Refused extends Schema.TaggedError<Refused>()("MailRefused", { issue: Issue }) {
  override get message(): string {
    return this.issue
  }
}

class AttachmentNotFound extends Schema.TaggedError<AttachmentNotFound>()("AttachmentNotFound", {
  messageId: Wire.MessageId,
  part: Wire.PartId,
  available: Schema.Array(Wire.PartId)
}) {
  override get message(): string {
    return this.available.length === 0
      ? `message ${this.messageId} has no attachments`
      : `message ${this.messageId} has no attachment ${this.part} (available: ${this.available.join(", ")})`
  }
}

export const refuse = (issue: string) => Effect.fail(new Refused({ issue: Issue.make(issue) }))

export const search = Effect.fn("MailOperations.search")(function*(query: Mail.Query, max: Client.Max) {
  const client = yield* Client.make

  const [messages, known] = yield* Effect.all([client.search(query, max), client.labels], {
    concurrency: "unbounded"
  })

  return messages.map((each) => Mail.summary(each, known))
})

export const get = Effect.fn("MailOperations.get")(function*(id: Wire.MessageId) {
  const client = yield* Client.make

  const [message, known] = yield* Effect.all([client.message(id, "full"), client.labels], {
    concurrency: "unbounded"
  })

  return Mail.full(message, known)
})

export const thread = Effect.fn("MailOperations.thread")(function*(id: Wire.ThreadId) {
  const client = yield* Client.make

  const [messages, known] = yield* Effect.all([client.thread(id), client.labels], {
    concurrency: "unbounded"
  })

  return messages.map((each) => Mail.full(each, known))
})

export const attachment = Effect.fn("MailOperations.attachment")(function*(
  id: Wire.MessageId,
  part: Wire.PartId,
  out: Option.Option<Paths.File>
) {
  const client = yield* Client.make
  const message = yield* client.message(id, "full")

  const found = yield* Effect.fromOption(Mail.attachmentPart(message, part)).pipe(
    Effect.mapError(() =>
      new AttachmentNotFound({
        messageId: id,
        part,
        available: Mail.attachments(message).map((each) => each.id)
      })
    )
  )

  const bytes = yield* Mail.AttachmentSource.match(found.source, {
    Inline: ({ data }) => Effect.succeed(Mail.decodeBytes(data)),
    External: ({ attachmentId }) =>
      Effect.map(
        client.attachment(id, attachmentId),
        (body) => body.data === undefined ? new Uint8Array(0) : Mail.decodeBytes(body.data)
      ),
    Empty: () => Effect.succeed(new Uint8Array(0))
  })

  return yield* Attachment.read(found, bytes, out)
})

const hasBlank = (addresses: ReadonlyArray<Mail.Address>): boolean => addresses.some((each) => each.trim() === "")

export const send = Effect.fn("MailOperations.send")(function*(draft: Mail.Draft) {
  if (draft.to.length === 0 || hasBlank(draft.to) || hasBlank(draft.cc) || hasBlank(draft.bcc)) {
    return yield* refuse("give non-blank recipient addresses")
  }

  const client = yield* Client.make
  const sent = yield* client.send(draft, Option.none())

  return { action: "sent", ...sent }
})

export const reply = Effect.fn("MailOperations.reply")(function*(
  id: Wire.MessageId,
  body: Mail.Body,
  to: ReadonlyArray<Mail.Address>,
  cc: ReadonlyArray<Mail.Address>,
  bcc: ReadonlyArray<Mail.Address>
) {
  if (hasBlank(to) || hasBlank(cc) || hasBlank(bcc)) {
    return yield* refuse("give non-blank recipient addresses")
  }

  const client = yield* Client.make
  const original = yield* client.message(id, "metadata")
  const draft = Mail.replyDraft(original, body, to, cc, bcc)
  const sent = yield* client.send(draft, Option.some(original.threadId))

  return { action: "sent", ...sent }
})

export const labels = Effect.fn("MailOperations.labels")(function*() {
  const client = yield* Client.make

  return yield* client.labels
})

export const label = Effect.fn("MailOperations.label")(function*(
  id: Wire.MessageId,
  add: ReadonlyArray<Mail.LabelQuery>,
  remove: ReadonlyArray<Mail.LabelQuery>
) {
  const client = yield* Client.make
  const known = yield* client.labels

  const resolve = Effect.fn(function*(names: ReadonlyArray<Mail.LabelQuery>) {
    return yield* Effect.forEach(names, (name) =>
      Option.match(Mail.resolveLabel(known, name), {
        onNone: () => refuse(`Gmail has no label ${name}`),
        onSome: Effect.succeed
      }))
  })

  const changes = Mail.labelChanges(yield* resolve(add), yield* resolve(remove))
  const changed = yield* client.label(id, changes.add, changes.remove)

  return { id: changed.id, labels: Mail.labelNames(known, changed.labelIds ?? []) }
})
