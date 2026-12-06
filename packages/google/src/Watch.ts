import { Effect, FileSystem, Option, Path, Record, Schema, Semaphore } from "effect"
import { Time } from "eld"
import type * as Extension from "eld/Extension"
import * as FileError from "eld/FileError"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"
import * as Calendar from "./Calendar/Calendar.ts"
import * as Client from "./Client.ts"
import * as Mail from "./Mail/Mail.ts"
import * as Subjects from "./Subjects.ts"
import * as Timers from "./Timers.ts"
import * as Wire from "./Wire.ts"

export const Config = Schema.Struct({
  calendars: Schema.Array(Wire.CalendarId),
  mailEvery: Time.Minutes.pipe(Schema.withDecodingDefaultKey(Effect.succeed(Time.Minutes.make(2)))),
  calendarEvery: Time.Minutes.pipe(Schema.withDecodingDefaultKey(Effect.succeed(Time.Minutes.make(5))))
}).annotate({ identifier: "GoogleSensorConfig" })

export type Config = typeof Config.Type

export const State = Schema.Struct({
  mail: Schema.optional(Wire.HistoryId),
  calendars: Schema.Record(Wire.CalendarId, Wire.SyncToken),
  timers: Schema.optional(Timers.Emitted)
}).annotate({ identifier: "GoogleWatchState" })

export type State = typeof State.Type

const mail = Kind.Kind.make("google/mail")

const calendar = Kind.Kind.make("google/calendar")

const INBOX = Wire.LabelId.make("INBOX")

const mailSignal = (
  each: { readonly id: Wire.MessageId; readonly threadId: Wire.ThreadId },
  at: Time.EpochMillis
) => ({
  kind: mail,
  key: Signal.Key.make(each.id),
  subject: Subjects.mail(each.id),
  at,
  data: { id: each.id, threadId: each.threadId }
})

const calendarSignals = (id: Wire.CalendarId, events: ReadonlyArray<Wire.Event>, at: Time.EpochMillis) =>
  events.map((event) => ({
    kind: calendar,
    key: Signal.Key.make(`${id} ${event.id}`),
    subject: Subjects.event(event.id),
    at,
    data: { calendar: id, id: event.id, status: event.status ?? "confirmed" }
  }))

const StateJson = Schema.fromJsonString(State)

const FILE = "watch.json"

const read = Effect.fn("Watch.read")(function*(storage: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.join(storage, FILE)

  if (!(yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false)))) {
    const empty: State = { calendars: {} }

    return empty
  }

  const text = yield* fs.readFileString(file).pipe(Effect.mapError(FileError.unreadable(file)))

  return yield* Schema.decodeEffect(StateJson)(text).pipe(Effect.orDie)
})

const write = Effect.fn("Watch.write")(function*(storage: string, state: State) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.join(storage, FILE)
  const staged = `${file}.tmp`

  yield* fs.writeFileString(staged, yield* Schema.encodeEffect(StateJson)(state).pipe(Effect.orDie)).pipe(
    Effect.andThen(fs.rename(staged, file)),
    Effect.mapError(FileError.unwritable(file))
  )
})

interface Store {
  readonly read: Effect.Effect<State, FileError.FileError>
  readonly change: (next: (state: State) => State) => Effect.Effect<void, FileError.FileError>
}

const store = Effect.fn("Watch.store")(function*(storage: string) {
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
  const lock = yield* Semaphore.make(1)

  const value: Store = {
    read: read(storage).pipe(Effect.provide(context)),
    change: (next) =>
      lock.withPermits(1)(Effect.flatMap(read(storage), (state) => write(storage, next(state)))).pipe(
        Effect.provide(context)
      )
  }

  return value
})

const now = Effect.map(Effect.clockWith((clock) => clock.currentTimeMillis), Time.EpochMillis.make)

const watchMail = Effect.fn("Watch.mail")(function*(client: Client.Client, sensing: Extension.Sensing, files: Store) {
  const state = yield* files.read

  if (state.mail === undefined) {
    const profile = yield* client.profile

    yield* files.change((latest) => ({ ...latest, mail: profile.historyId }))

    return yield* Effect.logInfo("watching mail from now")
  }

  const outcome = yield* client.history(state.mail).pipe(
    Effect.asSome,
    Effect.catchTag("GoogleGone", () => Effect.succeedNone)
  )

  if (Option.isNone(outcome)) {
    const profile = yield* client.profile

    yield* files.change((latest) => ({ ...latest, mail: profile.historyId }))

    return yield* Effect.logWarning("mail history was too old; watching mail from now")
  }

  const found = Mail.added(outcome.value.records, INBOX)

  const received = yield* Effect.forEach(
    found,
    (each) =>
      client.message(each.id, "metadata").pipe(
        Effect.map(Mail.receivedAt),
        Effect.catch((error) =>
          Effect.logWarning("couldn't read message time; using now").pipe(
            Effect.annotateLogs({ reason: error.message }),
            Effect.as(Option.none<Time.EpochMillis>())
          )
        ),
        Effect.map((at) => ({ each, at }))
      ),
    { concurrency: 5 }
  )

  const stamped = yield* now
  const signals = received.map(({ each, at }) => mailSignal(each, Mail.clampedAt(at, stamped)))

  yield* Effect.forEach(signals, sensing.emit, { discard: true })
  yield* files.change((latest) => ({ ...latest, mail: outcome.value.latest }))

  if (signals.length > 0) yield* Effect.logInfo("new mail").pipe(Effect.annotateLogs({ count: signals.length }))
})

const watchCalendar = Effect.fn("Watch.calendar")(function*(
  client: Client.Client,
  sensing: Extension.Sensing,
  files: Store,
  id: Wire.CalendarId
) {
  const state = yield* files.read
  const since = Record.get(state.calendars, id)

  const outcome = yield* client.sync(id, since).pipe(
    Effect.asSome,
    Effect.catchTag("GoogleGone", () => Effect.succeedNone)
  )

  const fresh = Option.isNone(since) || Option.isNone(outcome)
  const synced = Option.isSome(outcome) ? outcome.value : yield* client.sync(id, Option.none())

  if (!fresh) {
    const signals = calendarSignals(id, synced.events, yield* now)

    yield* Effect.forEach(signals, sensing.emit, { discard: true })

    if (signals.length > 0) {
      yield* Effect.logInfo("calendar changed").pipe(Effect.annotateLogs({ count: signals.length }))
    }
  }

  yield* Option.match(synced.next, {
    onNone: () => Effect.void,
    onSome: (token) => files.change((latest) => ({ ...latest, calendars: { ...latest.calendars, [id]: token } }))
  })
})

const AHEAD = 2 * 86_400_000

const schedule = Effect.fn("Watch.schedule")(function*(
  client: Client.Client,
  sensing: Extension.Sensing,
  files: Store,
  calendars: ReadonlyArray<Wire.CalendarId>
) {
  const at = yield* now
  const from = Calendar.at(new Date(at).toISOString())
  const to = Calendar.at(new Date(at + AHEAD).toISOString())

  const events = yield* Effect.forEach(
    calendars,
    (id) => Effect.map(client.events(id, from, to), (found) => found.map((event) => ({ calendar: id, event })))
  )

  const state = yield* files.read
  const planned = Timers.plan(Option.fromNullishOr(state.timers), Timers.timers(events.flat(), at), at)

  yield* Effect.forEach(planned.emit, (timer) => sensing.emit(timer), { discard: true })
  yield* Effect.forEach(planned.cancel, ({ kind, key }) => sensing.cancel(kind, key), { discard: true })
  yield* files.change((latest) => ({ ...latest, timers: planned.emitted }))

  if (planned.emit.length + planned.cancel.length > 0) {
    yield* Effect.logInfo("event timers changed").pipe(
      Effect.annotateLogs({ set: planned.emit.length, cancelled: planned.cancel.length })
    )
  }
})

const forever = <R>(every: Time.Minutes, tick: Effect.Effect<void, { readonly message: string }, R>) =>
  tick.pipe(
    Effect.catch((error) =>
      Effect.logWarning("google watch failed").pipe(Effect.annotateLogs({ reason: error.message }))
    ),
    Effect.andThen(Effect.sleep(`${every} minutes`)),
    Effect.forever
  )

export const run = Effect.fn("Watch.run")(function*(config: Config, sensing: Extension.Sensing) {
  const client = yield* Client.make
  const files = yield* store(sensing.storage)

  yield* Effect.all([
    forever(config.mailEvery, watchMail(client, sensing, files)),
    forever(
      config.calendarEvery,
      Effect.forEach(config.calendars, (id) => watchCalendar(client, sensing, files, id), { discard: true }).pipe(
        Effect.andThen(schedule(client, sensing, files, config.calendars))
      )
    )
  ], { concurrency: "unbounded", discard: true })
})
