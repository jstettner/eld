import { Console, DateTime, Effect, Option, Path, Schema, Stdio, Stream } from "effect"
import { Argument, Command, Flag } from "effect/cli"
import * as Paths from "eld/Paths"
import * as Attachment from "./Attachment.ts"
import * as Calendar from "./Calendar.ts"
import * as Client from "./Client.ts"
import * as Mail from "./Mail.ts"
import * as Wire from "./Wire.ts"

const out = (
  value:
    | Schema.Json
    | Calendar.Summary
    | ReadonlyArray<Calendar.Summary>
    | Mail.Full
    | ReadonlyArray<Mail.Full>
    | Attachment.Read
) => Console.log(JSON.stringify(value, null, 2))

const list = (value: Option.Option<string>): ReadonlyArray<string> =>
  Option.match(value, {
    onNone: () => [],
    onSome: (each) => each.split(",").map((part) => part.trim()).filter((part) => part !== "")
  })

class Refused
  extends Schema.TaggedError<Refused>()("Refused", { issue: Schema.String.pipe(Schema.brand("CliIssue")) })
{
  override get message(): string {
    return this.issue
  }
}

class EventNotFound extends Schema.TaggedError<EventNotFound>()("EventNotFound", {
  calendar: Wire.CalendarId,
  event: Wire.EventId,
  cause: Schema.Defect()
}) {
  override get message(): string {
    return `event ${this.event} wasn't found on the ${this.calendar} calendar (HTTP 404); if it's on a shared calendar, pass --calendar <address>`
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

const PRIMARY = Wire.CalendarId.make("primary")

const refuse = (issue: string) => Effect.fail(new Refused({ issue: Refused.fields.issue.make(issue) }))

const stdinText = Effect.gen(function*() {
  const stdio = yield* Stdio.Stdio

  if (yield* stdio.stdinIsTerminal) return yield* refuse("give --body, or pipe the body on stdin")

  return yield* stdio.stdin.pipe(Stream.decodeText(), Stream.mkString)
})

const bodyOf = (flag: Option.Option<string>) =>
  Option.match(flag, { onNone: () => stdinText, onSome: Effect.succeed }).pipe(Effect.map(Mail.Body.make))

const messageId = Argument.String("id").pipe(
  Argument.withSchema(Wire.MessageId),
  Argument.withDescription("A Gmail message id")
)

const search = Command.make(
  "search",
  {
    query: Argument.String("query").pipe(Argument.withDescription("A Gmail search, as in Gmail's search box")),
    max: Flag.Int("max").pipe(Flag.withDefault(20), Flag.withDescription("At most this many messages"))
  },
  Effect.fn(function*({ query, max }) {
    const client = yield* Client.make

    yield* out((yield* client.search(query, Client.max(max))).map(Mail.summary))
  })
).pipe(
  Command.withDescription("Messages matching a Gmail search: id, thread, from, to, subject, date, snippet, labels")
)

const get = Command.make(
  "get",
  { id: messageId },
  Effect.fn(function*({ id }) {
    const client = yield* Client.make

    yield* out(Mail.full(yield* client.message(id, "full")))
  })
).pipe(Command.withDescription("One message, with its plain-text body and attachments"))

const thread = Command.make(
  "thread",
  {
    id: Argument.String("thread").pipe(
      Argument.withSchema(Wire.ThreadId),
      Argument.withDescription("A Gmail thread id")
    )
  },
  Effect.fn(function*({ id }) {
    const client = yield* Client.make

    yield* out((yield* client.thread(id)).map(Mail.full))
  })
).pipe(Command.withDescription("Every message in a thread, oldest first, with bodies and attachments"))

const attachment = Command.make(
  "attachment",
  {
    id: messageId,
    part: Argument.String("part").pipe(
      Argument.withSchema(Wire.PartId),
      Argument.withDescription("An attachment id from mail get or mail thread")
    ),
    out: Flag.String("out").pipe(
      Flag.optional,
      Flag.withDescription("Save the raw attachment to this file or directory instead of extracting text")
    )
  },
  Effect.fn(function*({ id, part, out: destination }) {
    const client = yield* Client.make
    const path = yield* Path.Path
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

    const target = Option.map(destination, (each) => Paths.File.make(path.resolve(each)))

    yield* out(yield* Attachment.read(found, bytes, target))
  })
).pipe(Command.withDescription("Read or save an email attachment"))

const recipients = {
  to: Flag.String("to").pipe(Flag.optional, Flag.withDescription("Comma-separated addresses")),
  cc: Flag.String("cc").pipe(Flag.optional, Flag.withDescription("Comma-separated addresses")),
  bcc: Flag.String("bcc").pipe(Flag.optional, Flag.withDescription("Comma-separated addresses"))
}

const body = Flag.String("body").pipe(Flag.optional, Flag.withDescription("The plain-text body; or pipe it on stdin"))

const send = Command.make(
  "send",
  { ...recipients, subject: Flag.String("subject"), body },
  Effect.fn(function*(flags) {
    const to = list(flags.to)

    if (to.length === 0) return yield* refuse("give --to")

    const client = yield* Client.make

    const sent = yield* client.send({
      to: to.map(Mail.address),
      cc: list(flags.cc).map(Mail.address),
      bcc: list(flags.bcc).map(Mail.address),
      subject: Mail.subject(flags.subject),
      body: yield* bodyOf(flags.body)
    }, Option.none())

    yield* out({ action: "sent", ...sent })
  })
).pipe(Command.withDescription("Send a plain-text email from the account eld signs in as"))

const reply = Command.make(
  "reply",
  { id: messageId, ...recipients, body },
  Effect.fn(function*(flags) {
    const client = yield* Client.make
    const original = yield* client.message(flags.id, "metadata")
    const messageHeader = Mail.header(original, "Message-ID")
    const references = [Mail.header(original, "References"), messageHeader].filter((each) => each !== "").join(" ")
    const to = list(flags.to)

    const sent = yield* client.send({
      to: (to.length > 0 ? to : [Mail.header(original, "Reply-To") || Mail.header(original, "From")]).map(Mail.address),
      cc: list(flags.cc).map(Mail.address),
      bcc: list(flags.bcc).map(Mail.address),
      subject: Mail.subject(Mail.replySubject(Mail.header(original, "Subject"))),
      body: yield* bodyOf(flags.body),
      inReplyTo: messageHeader === "" ? undefined : Mail.MessageIdHeader.make(messageHeader),
      references: references === "" ? undefined : Mail.ReferencesHeader.make(references)
    }, Option.some(original.threadId))

    yield* out({ action: "sent", ...sent })
  })
).pipe(Command.withDescription("Reply in a message's thread; to its sender unless --to says otherwise"))

const labels = Command.make(
  "labels",
  {},
  Effect.fn(function*() {
    const client = yield* Client.make

    yield* out(yield* client.labels)
  })
).pipe(Command.withDescription("Gmail's labels, with their ids"))

const label = Command.make(
  "label",
  {
    id: messageId,
    add: Flag.String("add").pipe(Flag.optional, Flag.withDescription("Comma-separated label names or ids to add")),
    remove: Flag.String("remove").pipe(
      Flag.optional,
      Flag.withDescription("Comma-separated label names or ids to remove")
    )
  },
  Effect.fn(function*({ id, add, remove }) {
    const client = yield* Client.make
    const known = yield* client.labels

    const resolve = Effect.fn(function*(names: ReadonlyArray<string>) {
      return yield* Effect.forEach(names, (name) =>
        Option.match(
          Option.fromNullishOr(
            known.find((each) => each.id === name || each.name.toLowerCase() === name.toLowerCase())
          ),
          { onNone: () => refuse(`Gmail has no label ${name}`), onSome: (each) => Effect.succeed(each.id) }
        ))
    })

    const changes = Mail.labelChanges(yield* resolve(list(add)), yield* resolve(list(remove)))
    const changed = yield* client.label(id, changes.add, changes.remove)

    yield* out({ id: changed.id, labels: changed.labelIds ?? [] })
  })
).pipe(Command.withDescription("Add or remove labels on a message (archive: --remove INBOX)"))

const mail = Command.make("mail").pipe(
  Command.withDescription("Gmail for the account eld signs in as"),
  Command.withSubcommands([search, get, thread, attachment, send, reply, labels, label])
)

const calendarFlag = Flag.String("calendar").pipe(
  Flag.withDefault("primary"),
  Flag.withSchema(Wire.CalendarId),
  Flag.withDescription("Which calendar: primary for the account's own, or another calendar's address")
)

const listCalendarFlag = Flag.String("calendar").pipe(
  Flag.withSchema(Wire.CalendarId),
  Flag.optional,
  Flag.withDescription(
    "Only this calendar: primary for the account's own, or another's address; default every calendar it can read"
  )
)

const updatesFlag = Flag.Literals("updates", ["all", "externalOnly", "none"]).pipe(
  Flag.withDefault("all"),
  Flag.withDescription("Who Google emails about the change")
)

const eventId = Argument.String("event").pipe(
  Argument.withSchema(Wire.EventId),
  Argument.withDescription("A calendar event id")
)

const moment = (value: string) =>
  Calendar.timed(Calendar.at(value)) || /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? Effect.succeed(Calendar.at(value))
    : refuse(`${value} needs a time zone offset (2026-11-27T09:00:00-05:00), or is a date (2026-11-27)`)

const optionalMoments = (value: Option.Option<string>) =>
  Option.match(value, { onNone: () => Effect.succeedNone, onSome: (each) => Effect.asSome(moment(each)) })

const optionalMoment = (value: Option.Option<string>) =>
  Option.match(value, { onNone: () => Effect.undefined, onSome: moment })

const events = Command.make(
  "list",
  {
    calendar: listCalendarFlag,
    from: Flag.String("from").pipe(
      Flag.optional,
      Flag.withDescription("Start, with an offset, or a date for its midnight here; default now")
    ),
    to: Flag.String("to").pipe(
      Flag.optional,
      Flag.withDescription("End, with an offset, or a date to include all of it; default a week after --from")
    )
  },
  Effect.fn(function*({ calendar, from, to }) {
    const client = yield* Client.make
    const zone = yield* DateTime.CurrentTimeZone
    const now = yield* DateTime.now

    const { start, end } = yield* Option.match(
      Calendar.range(yield* optionalMoments(from), yield* optionalMoments(to), now, zone),
      { onNone: () => refuse("--from or --to isn't a date"), onSome: Effect.succeed }
    )

    const ids = yield* Option.match(calendar, {
      onNone: () => Effect.map(client.calendars(), Calendar.readable),
      onSome: (id) => Effect.succeed([id])
    })

    const lists = yield* Effect.forEach(
      ids,
      (id) => Effect.map(client.events(id, start, end), (found) => ({ calendar: id, events: found }))
    )

    yield* out(Calendar.merged(lists, zone))
  })
).pipe(Command.withDescription("Events in a range, every page of them, soonest first"))

const event = Command.make(
  "get",
  { id: eventId, calendar: calendarFlag },
  Effect.fn(function*({ id, calendar }) {
    const client = yield* Client.make
    const zone = yield* DateTime.CurrentTimeZone

    const found = yield* client.event(calendar, id).pipe(
      Effect.mapError((error) =>
        error.status === 404 && calendar === PRIMARY ? new EventNotFound({ calendar, event: id, cause: error }) : error
      )
    )

    yield* out(Calendar.summary(found, calendar, zone))
  })
).pipe(Command.withDescription("One event"))

const details = {
  summary: Flag.String("summary").pipe(Flag.optional, Flag.withDescription("The title")),
  description: Flag.String("description").pipe(Flag.optional),
  location: Flag.String("location").pipe(Flag.optional),
  start: Flag.String("start").pipe(Flag.optional, Flag.withDescription("With an offset, or a date for all day")),
  end: Flag.String("end").pipe(Flag.optional, Flag.withDescription("With an offset, or the day after for all day")),
  attendees: Flag.String("attendees").pipe(Flag.optional, Flag.withDescription("Comma-separated; replaces the list")),
  free: Flag.Boolean("free").pipe(Flag.withDefault(false), Flag.withDescription("Show as free instead of busy"))
}

const changesFrom = Effect.fn(function*(flags: {
  readonly summary: Option.Option<string>
  readonly description: Option.Option<string>
  readonly location: Option.Option<string>
  readonly start: Option.Option<string>
  readonly end: Option.Option<string>
  readonly attendees: Option.Option<string>
  readonly free: boolean
}) {
  const changes: Calendar.Changes = {
    summary: Option.getOrUndefined(Option.map(flags.summary, Calendar.text)),
    description: Option.getOrUndefined(Option.map(flags.description, Calendar.text)),
    location: Option.getOrUndefined(Option.map(flags.location, Calendar.text)),
    start: yield* optionalMoment(flags.start),
    end: yield* optionalMoment(flags.end),
    attendees: Option.isSome(flags.attendees) ? list(flags.attendees).map(Calendar.email) : undefined,
    busy: flags.free ? Calendar.busy(false) : undefined
  }

  return changes
})

const create = Command.make(
  "create",
  { calendar: calendarFlag, updates: updatesFlag, ...details },
  Effect.fn(function*(flags) {
    const changes = yield* changesFrom(flags)

    if (changes.summary === undefined || changes.start === undefined || changes.end === undefined) {
      return yield* refuse("give --summary, --start and --end")
    }

    const client = yield* Client.make
    const zone = yield* DateTime.CurrentTimeZone
    const created = yield* client.create(flags.calendar, changes, flags.updates)

    yield* out({ action: "created", ...Calendar.summary(created, flags.calendar, zone) })
  })
).pipe(Command.withDescription("Create an event; Google emails attendees unless --updates says otherwise"))

const update = Command.make(
  "update",
  { id: eventId, calendar: calendarFlag, updates: updatesFlag, ...details },
  Effect.fn(function*(flags) {
    const client = yield* Client.make

    const changed = yield* client.update(
      flags.calendar,
      flags.id,
      Calendar.body(yield* changesFrom(flags)),
      flags.updates
    )

    yield* out({ action: "updated", ...Calendar.summary(changed, flags.calendar, yield* DateTime.CurrentTimeZone) })
  })
).pipe(Command.withDescription("Change only the fields given; --attendees replaces the whole list"))

const remove = Command.make(
  "delete",
  { id: eventId, calendar: calendarFlag, updates: updatesFlag },
  Effect.fn(function*({ id, calendar, updates }) {
    const client = yield* Client.make

    yield* client.remove(calendar, id, updates)
    yield* out({ action: "deleted", id })
  })
).pipe(Command.withDescription("Delete an event; Google emails attendees unless --updates says otherwise"))

const rsvp = Command.make(
  "rsvp",
  {
    id: eventId,
    answer: Argument.Literals("answer", ["accepted", "declined", "tentative"]),
    calendar: calendarFlag,
    updates: updatesFlag
  },
  Effect.fn(function*({ id, answer, calendar, updates }) {
    const client = yield* Client.make
    const current = yield* client.event(calendar, id)

    const attendees = yield* Option.match(Calendar.answered(current, answer), {
      onNone: () => refuse("that calendar isn't an attendee of this event"),
      onSome: Effect.succeed
    })

    const changed = yield* client.update(calendar, id, { attendees }, updates)

    yield* out({ action: answer, ...Calendar.summary(changed, calendar, yield* DateTime.CurrentTimeZone) })
  })
).pipe(Command.withDescription("Answer an invitation as the given calendar"))

const calendar = Command.make("calendar").pipe(
  Command.withDescription("Calendars the account eld signs in as can see"),
  Command.withSubcommands([events, event, create, update, remove, rsvp])
)

export const google = Command.make("eld-google").pipe(
  Command.withDescription("Gmail and Calendar for eld, as the account it signs in as. Every command prints JSON."),
  Command.withSubcommands([mail, calendar])
)
