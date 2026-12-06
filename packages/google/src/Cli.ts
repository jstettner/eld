import { Console, Effect, Option, Path, Schema, Stdio, Stream } from "effect"
import { Argument, Command, Flag } from "effect/cli"
import * as Paths from "eld/Paths"
import type * as Attachment from "./Attachment.ts"
import * as Calendar from "./Calendar/Calendar.ts"
import * as CalendarOperations from "./Calendar/Operations.ts"
import * as Client from "./Client.ts"
import * as Mail from "./Mail/Mail.ts"
import * as MailOperations from "./Mail/Operations.ts"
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
    query: Argument.String("query").pipe(
      Argument.withSchema(Mail.Query),
      Argument.withDescription("A Gmail search, as in Gmail's search box")
    ),
    max: Flag.Int("max").pipe(Flag.withDefault(20), Flag.withDescription("At most this many messages"))
  },
  Effect.fn(function*({ query, max }) {
    yield* out(yield* MailOperations.search(query, Client.max(max)))
  })
).pipe(
  Command.withDescription("Messages matching a Gmail search: id, thread, from, to, subject, date, snippet, labels")
)

const get = Command.make(
  "get",
  { id: messageId },
  Effect.fn(function*({ id }) {
    yield* out(yield* MailOperations.get(id))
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
    yield* out(yield* MailOperations.thread(id))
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
    const path = yield* Path.Path
    const target = Option.map(destination, (each) => Paths.File.make(path.resolve(each)))

    yield* out(yield* MailOperations.attachment(id, part, target))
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

    yield* out(
      yield* MailOperations.send({
        to: to.map(Mail.address),
        cc: list(flags.cc).map(Mail.address),
        bcc: list(flags.bcc).map(Mail.address),
        subject: Mail.subject(flags.subject),
        body: yield* bodyOf(flags.body)
      })
    )
  })
).pipe(Command.withDescription("Send a plain-text email from the account eld signs in as"))

const reply = Command.make(
  "reply",
  { id: messageId, ...recipients, body },
  Effect.fn(function*(flags) {
    yield* out(
      yield* MailOperations.reply(
        flags.id,
        yield* bodyOf(flags.body),
        list(flags.to).map(Mail.address),
        list(flags.cc).map(Mail.address),
        list(flags.bcc).map(Mail.address)
      )
    )
  })
).pipe(Command.withDescription("Reply in a message's thread; to its sender unless --to says otherwise"))

const labels = Command.make(
  "labels",
  {},
  Effect.fn(function*() {
    yield* out(yield* MailOperations.labels())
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
    yield* out(
      yield* MailOperations.label(
        id,
        list(add).map((each) => Mail.LabelQuery.make(each)),
        list(remove).map((each) => Mail.LabelQuery.make(each))
      )
    )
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
    yield* out(
      yield* CalendarOperations.list(
        calendar,
        Option.map(from, Calendar.at),
        Option.map(to, Calendar.at)
      )
    )
  })
).pipe(Command.withDescription("Events in a range, every page of them, soonest first"))

const event = Command.make(
  "get",
  { id: eventId, calendar: calendarFlag },
  Effect.fn(function*({ id, calendar }) {
    yield* out(yield* CalendarOperations.get(id, calendar))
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

const changesFrom = (flags: {
  readonly summary: Option.Option<string>
  readonly description: Option.Option<string>
  readonly location: Option.Option<string>
  readonly start: Option.Option<string>
  readonly end: Option.Option<string>
  readonly attendees: Option.Option<string>
  readonly free: boolean
}): Calendar.Changes => ({
  summary: Option.getOrUndefined(Option.map(flags.summary, Calendar.text)),
  description: Option.getOrUndefined(Option.map(flags.description, Calendar.text)),
  location: Option.getOrUndefined(Option.map(flags.location, Calendar.text)),
  start: Option.getOrUndefined(Option.map(flags.start, Calendar.at)),
  end: Option.getOrUndefined(Option.map(flags.end, Calendar.at)),
  attendees: Option.isSome(flags.attendees) ? list(flags.attendees).map(Calendar.email) : undefined,
  busy: flags.free ? Calendar.busy(false) : undefined
})

const create = Command.make(
  "create",
  { calendar: calendarFlag, updates: updatesFlag, ...details },
  Effect.fn(function*(flags) {
    const changes = changesFrom(flags)

    if (changes.summary === undefined || changes.start === undefined || changes.end === undefined) {
      return yield* refuse("give --summary, --start and --end")
    }

    yield* out(yield* CalendarOperations.create(flags.calendar, changes, flags.updates))
  })
).pipe(Command.withDescription("Create an event; Google emails attendees unless --updates says otherwise"))

const update = Command.make(
  "update",
  { id: eventId, calendar: calendarFlag, updates: updatesFlag, ...details },
  Effect.fn(function*(flags) {
    yield* out(yield* CalendarOperations.update(flags.calendar, flags.id, changesFrom(flags), flags.updates))
  })
).pipe(Command.withDescription("Change only the fields given; --attendees replaces the whole list"))

const remove = Command.make(
  "delete",
  { id: eventId, calendar: calendarFlag, updates: updatesFlag },
  Effect.fn(function*({ id, calendar, updates }) {
    yield* out(yield* CalendarOperations.remove(calendar, id, updates))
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
    yield* out(yield* CalendarOperations.rsvp(calendar, id, answer, updates))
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
