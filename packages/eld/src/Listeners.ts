import { Clock, Effect, FileSystem, Option, Path, Schedule, Schema, Semaphore } from "effect"
import { pathToFileURL } from "node:url"
import * as Decision from "./Decision/Decision.ts"
import * as DecisionFiles from "./Decision/DecisionFiles.ts"
import * as Environment from "./Environment/Environment.ts"
import * as Extension from "./Extension.ts"
import * as FileError from "./FileError.ts"
import { Home } from "./Home.ts"
import * as Job from "./Job/Job.ts"
import { Directory, File } from "./Paths.ts"
import { Pi } from "./Pi.ts"
import * as Settings from "./Settings/Settings.ts"
import * as SettingsFile from "./Settings/SettingsFile.ts"
import type * as Signal from "./Signal/Signal.ts"
import * as Command from "./Thread/Command.ts"
import * as Idle from "./Thread/Idle.ts"
import * as Thread from "./Thread/Thread.ts"
import * as ThreadFiles from "./Thread/ThreadFiles.ts"
import * as Time from "./Time.ts"

class NotLoadable extends Schema.TaggedError<NotLoadable>()("NotLoadable", { cause: Schema.Defect() }) {
  override get message(): string {
    return "it can't be loaded"
  }
}

class NotAnExtension extends Schema.TaggedError<NotAnExtension>()("NotAnExtension", {}) {
  override get message(): string {
    return "it doesn't export an eld extension as its default"
  }
}

export class LoadError extends Schema.TaggedError<LoadError>()("LoadError", {
  module: File,
  reason: Schema.Union([NotLoadable, NotAnExtension])
}) {
  override get message(): string {
    return `${this.module}: ${this.reason.message}`
  }
}

class NoSession extends Schema.TaggedError<NoSession>()("NoSession", { session: Job.SessionName }) {
  override get message(): string {
    return `eld.json has no session named ${this.session}`
  }
}

export class NoListener extends Schema.TaggedError<NoListener>()("NoListener", {}) {
  override get message(): string {
    return "eld.json has no listener to send through"
  }
}

const ExtensionModule = Schema.Struct({ default: Schema.declare(Extension.isExtension) })

const decodeModule = Schema.decodeUnknownEffect(ExtensionModule)

export const imported = Effect.fn("Listeners.imported")(function*(source: Settings.ResourcePath) {
  const path = yield* Path.Path
  const home = yield* Home
  const module = File.make(path.resolve(home.root, source))

  const loaded = yield* Effect.tryPromise({
    try: () => import(pathToFileURL(module).href),
    catch: (cause) => new LoadError({ module, reason: new NotLoadable({ cause }) })
  })

  return { module, loaded }
})

export const notAnExtension = (module: File) => new LoadError({ module, reason: new NotAnExtension({}) })

export const load = Effect.fn("Listeners.load")(function*(listener: Settings.Listener) {
  const { module, loaded } = yield* imported(listener.module)

  return yield* decodeModule(loaded).pipe(
    Effect.map((each) => each.default),
    Effect.mapError(() => notAnExtension(module))
  )
})

const notesFor = Effect.fn("Listeners.notesFor")(function*(session: Job.SessionName) {
  const files = yield* Effect.context<FileSystem.FileSystem | Path.Path | Home>()

  const notes: Extension.Notes = {
    note: (thread, text) => ThreadFiles.note(session, thread, text).pipe(Effect.provide(files))
  }

  return notes
})

const commandOf = (message: Thread.Message) => message.images.length > 0 ? Option.none() : Command.parse(message.text)

const run = Effect.fn("Listeners.run")(function*(listener: Settings.Listener, settings: Settings.Settings) {
  const pi = yield* Pi
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home
  const extension = yield* load(listener)

  const session = yield* Effect.fromOption(Settings.named(settings, listener.session)).pipe(
    Effect.mapError(() => new NoSession({ session: listener.session }))
  )

  const files = yield* Effect.context<FileSystem.FileSystem | Path.Path | Home>()
  const locks = new Map<Thread.Name, Semaphore.Semaphore>()

  const lockFor = Effect.fn("Listeners.lockFor")(function*(thread: Thread.Name) {
    const existing = locks.get(thread)

    if (existing !== undefined) return existing

    const made = yield* Semaphore.make(1)

    locks.set(thread, made)

    return made
  })

  const person = Settings.personOf(settings)

  const chatWith = (thread: Thread.Name) =>
    Environment.Run.cases.Chat.make({
      listener: extension.name,
      thread,
      channel: Option.getOrUndefined(extension.channel)
    })

  const answer = (thread: Thread.Name, message: Thread.Message, onEvent: Option.Option<Thread.TurnObserver>) =>
    Option.match(commandOf(message), {
      onNone: () => pi.turn(listener.session, session, chatWith(thread), person, message, onEvent),
      onSome: Command.Command.match({
        New: () => pi.fresh(listener.session, thread).pipe(Effect.as(Command.started)),
        Status: () => pi.status(listener.session, session, chatWith(thread), person).pipe(Effect.map(Command.describe)),
        Compact: () =>
          pi.compact(listener.session, session, chatWith(thread), person).pipe(
            Effect.tap(() => ThreadFiles.markCompacted(listener.session, thread).pipe(Effect.provide(files))),
            Effect.map(Command.compacted)
          )
      })
    })

  const storage = Directory.make(path.join(home.root, "listeners", extension.name))

  yield* fs.makeDirectory(storage, { recursive: true }).pipe(Effect.mapError(FileError.unwritable(storage)))

  const eld: Extension.Eld = {
    ...(yield* notesFor(listener.session)),
    storage,
    ...(yield* Extension.signals(extension.name)),
    steer: (thread, message) =>
      Option.isSome(commandOf(message))
        ? Effect.succeed(Thread.Steered.make(false))
        : ThreadFiles.waiting(listener.session, thread).pipe(
          Effect.provide(files),
          Effect.orElseSucceed(() => true),
          Effect.flatMap((sentSince) =>
            sentSince ? Effect.succeed(Thread.Steered.make(false)) : pi.steer(listener.session, thread, message)
          )
        ),
    turn: (thread, message, onEvent) =>
      Effect.flatMap(lockFor(thread), (lock) => lock.withPermits(1)(answer(thread, message, onEvent)))
  }

  const compactIdle = (idle: Time.Minutes) =>
    Effect.gen(function*() {
      const now = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

      yield* Effect.forEach(yield* ThreadFiles.threads(listener.session), (thread) =>
        Effect.gen(function*() {
          const last = yield* ThreadFiles.activity(listener.session, thread)
          const compacted = yield* ThreadFiles.compactedAt(listener.session, thread)

          if (Option.isNone(last) || !Idle.due(last.value, compacted, idle, now)) return

          const lock = yield* lockFor(thread)

          const outcome = yield* lock.withPermits(1)(
            pi.compact(listener.session, session, chatWith(thread), person).pipe(
              Effect.tap(() => ThreadFiles.markCompacted(listener.session, thread))
            )
          )

          yield* Effect.logInfo(
            Command.Compaction.guards.Compacted(outcome) ? "conversation compacted" : "nothing to compact"
          ).pipe(Effect.annotateLogs({ thread }))
        }))
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning("idle compaction failed").pipe(Effect.annotateLogs({ reason: error.message }))
      )
    )

  if (session.compactAfterIdle !== undefined) {
    yield* compactIdle(session.compactAfterIdle).pipe(
      Effect.repeat(Schedule.spaced("10 minutes")),
      Effect.forkScoped
    )
  }

  yield* Effect.logInfo("listener started").pipe(Effect.annotateLogs({ listener: extension.name }))
  yield* extension.run(listener.config, eld)
})

export const start = Effect.fn("Listeners.start")(function*(settings: Settings.Settings) {
  yield* Effect.forEach(settings.listeners, (listener) =>
    run(listener, settings).pipe(
      Effect.tapError((error) =>
        Effect.logError("listener failed").pipe(Effect.annotateLogs({ module: listener.module, reason: error.message }))
      ),
      Effect.retry(Schedule.min([Schedule.exponential("1 second"), Schedule.spaced("5 minutes")])),
      Effect.forkScoped
    ))
})

export const send = Effect.fn("Listeners.send")(function*(
  to: Option.Option<Extension.Recipient>,
  text: Thread.Text,
  about: ReadonlyArray<Signal.Subject>
) {
  const settings = yield* SettingsFile.read()

  const listener = yield* Effect.fromOption(Option.fromNullishOr(settings.listeners[0])).pipe(
    Effect.mapError(() => new NoListener({}))
  )

  const decisions = yield* DecisionFiles.all()

  yield* Effect.forEach(about, (subject) =>
    Option.match(Decision.repeat(decisions, subject), {
      onNone: () => Effect.void,
      onSome: (told) => Effect.fail(new Decision.Repeated({ subject, told: told.at }))
    }))

  const extension = yield* load(listener)

  yield* extension.send(listener.config, yield* notesFor(listener.session), to, text)

  const at = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

  yield* DecisionFiles.record(
    about.map((subject) =>
      Decision.Entry.cases.Decided.make({ subject, at, disposition: Decision.Disposition.cases.Told.make({}) })
    )
  )
})
