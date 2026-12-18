import { Array, Clock, Effect, FileSystem, Option, Path, Record, Result, Schedule, Schema, Semaphore } from "effect"
import { pathToFileURL } from "node:url"
import * as Decision from "./Decision/Decision.ts"
import * as DecisionFiles from "./Decision/DecisionFiles.ts"
import * as Environment from "./Environment/Environment.ts"
import * as Extension from "./Extension.ts"
import * as FileError from "./FileError.ts"
import { Home } from "./Home.ts"
import type * as Job from "./Job/Job.ts"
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
    return "it doesn't export an eld extension or sensor as its default"
  }
}

class NameMismatch extends Schema.TaggedError<NameMismatch>()("NameMismatch", {
  expected: Extension.Name,
  actual: Extension.Name
}) {
  override get message(): string {
    return `it exports ${this.actual}, not ${this.expected}`
  }
}

export class LoadError extends Schema.TaggedError<LoadError>()("LoadError", {
  module: File,
  reason: Schema.Union([NotLoadable, NotAnExtension, NameMismatch])
}) {
  override get message(): string {
    return `${this.module}: ${this.reason.message}`
  }
}

export class NoChannel extends Schema.TaggedError<NoChannel>()("NoChannel", {}) {
  override get message(): string {
    return "eld.json has no channel package to send through"
  }
}

const Module = Schema.Struct({
  default: Schema.Union([Schema.declare(Extension.isExtension), Schema.declare(Extension.isSensor)])
})

const decodeModule = Schema.decodeUnknownOption(Module)

const load = Effect.fn("Packages.load")(function*(name: Extension.Name, source: Settings.ResourcePath) {
  const path = yield* Path.Path
  const home = yield* Home
  const module = File.make(path.resolve(home.root, source))

  const imported = yield* Effect.tryPromise({
    try: () => import(pathToFileURL(module).href),
    catch: (cause) => new LoadError({ module, reason: new NotLoadable({ cause }) })
  })

  const decoded = decodeModule(imported)

  if (Option.isNone(decoded)) return yield* new LoadError({ module, reason: new NotAnExtension({}) })

  const loaded = decoded.value.default

  if (loaded.name !== name) {
    return yield* new LoadError({ module, reason: new NameMismatch({ expected: name, actual: loaded.name }) })
  }

  return loaded
})

export const redact = Effect.fn("Packages.redact")(function*(name: Extension.Name, pkg: Settings.Package) {
  if (pkg.module === undefined) return pkg.config

  const loaded = yield* load(name, pkg.module)

  return yield* loaded.redact(pkg.config)
})

const notesFor = Effect.fn("Packages.notesFor")(function*(about: ReadonlyArray<Signal.Subject> = []) {
  const files = yield* Effect.context<FileSystem.FileSystem | Path.Path | Home>()

  const notes: Extension.Notes = {
    note: (session, thread, text) => ThreadFiles.note(session, thread, text, about).pipe(Effect.provide(files))
  }

  return notes
})

const commandOf = (message: Thread.Message) => message.images.length > 0 ? Option.none() : Command.parse(message.text)

const lockIn = (locks: Map<string, Semaphore.Semaphore>, session: Job.SessionName, thread: Thread.Name) => {
  const key = `${session}/${thread}`
  const existing = locks.get(key)

  if (existing !== undefined) return existing

  const made = Semaphore.makeUnsafe(1)

  locks.set(key, made)

  return made
}

const runChannel = Effect.fn("Packages.runChannel")(function*(
  pkg: Settings.Package,
  extension: Extension.Extension,
  storage: Directory,
  settings: Settings.Settings,
  locks: Map<string, Semaphore.Semaphore>
) {
  const pi = yield* Pi
  const path = yield* Path.Path
  const home = yield* Home
  const files = yield* Effect.context<FileSystem.FileSystem | Path.Path | Home>()
  const person = Settings.personOf(settings)

  const workspaceFor = (thread: Thread.Name) => Directory.make(path.join(home.root, "workspaces", thread))

  const answer = (
    sessionName: Job.SessionName,
    target: Settings.Session,
    chat: Environment.Chat,
    message: Thread.Message,
    commands: Thread.Commands,
    onEvent: Option.Option<Thread.TurnObserver>
  ) =>
    Option.match(commands === "allowed" ? commandOf(message) : Option.none(), {
      onNone: () => pi.turn(sessionName, target, chat, person, message, onEvent),
      onSome: Command.Command.match({
        New: () => pi.fresh(sessionName, chat.thread).pipe(Effect.as(Command.started)),
        Status: () => pi.status(sessionName, target, chat, person).pipe(Effect.map(Command.describe)),
        Compact: () =>
          pi.compact(sessionName, target, chat, person).pipe(
            Effect.tap(() => ThreadFiles.markCompacted(sessionName, chat.thread).pipe(Effect.provide(files))),
            Effect.map(Command.compacted)
          )
      })
    })

  const eld: Extension.Eld = {
    ...(yield* notesFor()),
    storage,
    ...(yield* Extension.signals(extension.name)),
    steer: (sessionName, thread, message) =>
      Option.isSome(commandOf(message))
        ? Effect.succeed(Thread.Steered.make(false))
        : ThreadFiles.waiting(sessionName, thread).pipe(
          Effect.provide(files),
          Effect.orElseSucceed(() => true),
          Effect.flatMap((sentSince) =>
            sentSince ? Effect.succeed(Thread.Steered.make(false)) : pi.steer(sessionName, thread, message)
          )
        ),
    turn: ({ session: sessionName, thread, message, commands, context, onEvent }) =>
      Result.match(Settings.resolveSession(settings, sessionName), {
        onFailure: (issue) =>
          Effect.fail(
            new Extension.BadSession({ extension: extension.name, issue: Extension.SessionIssue.make(issue) })
          ),
        onSuccess: (target) => {
          const chat = Environment.Run.cases.Chat.make({
            listener: extension.name,
            thread,
            channel: Option.getOrUndefined(extension.channel),
            context: Option.getOrUndefined(context),
            workspace: target.isolated === true ? workspaceFor(thread) : undefined
          })

          return lockIn(locks, sessionName, thread).withPermits(1)(
            answer(sessionName, target, chat, message, commands, onEvent)
          )
        }
      }),
    hear: (sessionName, thread, text) => ThreadFiles.hear(sessionName, thread, text).pipe(Effect.provide(files))
  }

  yield* Effect.logInfo("listener started").pipe(Effect.annotateLogs({ listener: extension.name }))
  yield* extension.run(pkg.config, eld)
})

const compactIdle = (
  sessionName: Job.SessionName,
  target: Settings.Session,
  person: Settings.Person,
  idle: Time.Minutes,
  locks: Map<string, Semaphore.Semaphore>
) =>
  Effect.gen(function*() {
    const pi = yield* Pi
    const path = yield* Path.Path
    const home = yield* Home
    const now = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

    yield* Effect.forEach(yield* ThreadFiles.threads(sessionName), (thread) =>
      Effect.gen(function*() {
        const last = yield* ThreadFiles.activity(sessionName, thread)
        const compacted = yield* ThreadFiles.compactedAt(sessionName, thread)

        if (Option.isNone(last) || !Idle.due(last.value, compacted, idle, now)) return

        const chat = Environment.Run.cases.Chat.make({
          listener: Extension.Name.make("eld"),
          thread,
          workspace: target.isolated === true ? Directory.make(path.join(home.root, "workspaces", thread)) : undefined
        })

        const outcome = yield* lockIn(locks, sessionName, thread).withPermits(1)(
          pi.compact(sessionName, target, chat, person).pipe(
            Effect.tap(() => ThreadFiles.markCompacted(sessionName, thread))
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

const run = Effect.fn("Packages.run")(function*(
  name: Extension.Name,
  pkg: Settings.Package,
  source: Settings.ResourcePath,
  settings: Settings.Settings,
  locks: Map<string, Semaphore.Semaphore>
) {
  const fs = yield* FileSystem.FileSystem
  const loaded = yield* load(name, source)
  const storage = yield* Extension.storage(name)

  yield* fs.makeDirectory(storage, { recursive: true }).pipe(Effect.mapError(FileError.unwritable(storage)))

  if (Extension.isExtension(loaded)) {
    yield* runChannel(pkg, loaded, storage, settings, locks)

    return
  }

  yield* Effect.logInfo("sensor started").pipe(Effect.annotateLogs({ sensor: loaded.name }))
  yield* loaded.run(pkg.config, { storage, ...(yield* Extension.signals(loaded.name)) })
})

export const start = Effect.fn("Packages.start")(function*(settings: Settings.Settings) {
  const locks = new Map<string, Semaphore.Semaphore>()
  const person = Settings.personOf(settings)

  yield* Effect.forEach(
    Record.keys(settings.sessions),
    (sessionName) =>
      Result.match(Settings.resolveSession(settings, sessionName), {
        onFailure: () => Effect.void,
        onSuccess: (target) =>
          target.compactAfterIdle === undefined
            ? Effect.void
            : compactIdle(sessionName, target, person, target.compactAfterIdle, locks).pipe(
              Effect.repeat(Schedule.spaced("10 minutes")),
              Effect.forkScoped
            )
      })
  )

  const entries = Record.toEntries(settings.packages).flatMap(([name, pkg]) =>
    pkg.module === undefined ? [] : [{ name, pkg, source: pkg.module }]
  )

  yield* Effect.forEach(entries, ({ name, pkg, source }) =>
    run(name, pkg, source, settings, locks).pipe(
      Effect.tapError((error) =>
        Effect.logError("package failed").pipe(
          Effect.annotateLogs({ package: name, module: source, reason: error.message })
        )
      ),
      Effect.retry(Schedule.min([Schedule.exponential("1 second"), Schedule.spaced("5 minutes")])),
      Effect.forkScoped
    ))
})

const channelOf = Effect.fn("Packages.channelOf")(function*(settings: Settings.Settings) {
  for (const [name, pkg] of Record.toEntries(settings.packages)) {
    if (pkg.module === undefined) continue

    const loaded = yield* load(name, pkg.module)

    if (Extension.isExtension(loaded)) return { extension: loaded, pkg }
  }

  return yield* new NoChannel({})
})

export const send = Effect.fn("Packages.send")(function*(
  to: Option.Option<Extension.Recipient>,
  text: Thread.Text,
  about: ReadonlyArray<Signal.Subject>
) {
  const settings = yield* SettingsFile.read()
  const { extension, pkg } = yield* channelOf(settings)
  const decisions = yield* DecisionFiles.all()

  const zone = Option.getOrUndefined(Settings.zoneOf(settings))

  yield* Effect.forEach(about, (subject) =>
    Option.match(Decision.repeat(decisions, subject), {
      onNone: () => Effect.void,
      onSome: (told) => Effect.fail(new Decision.Repeated({ subject, told: told.at, zone }))
    }))

  yield* extension.send(pkg.config, yield* notesFor(about), to, text)

  const at = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

  yield* DecisionFiles.record(
    about.map((subject) =>
      Decision.Entry.cases.Decided.make({ subject, at, disposition: Decision.Disposition.cases.Told.make({}) })
    )
  )
})

export const rpcs = Effect.fn("Packages.rpcs")(function*() {
  const settings = yield* SettingsFile.read().pipe(
    Effect.catch((error) =>
      Effect.logWarning("couldn't read eld.json for package RPCs").pipe(
        Effect.annotateLogs({ reason: error.message }),
        Effect.as(Settings.empty)
      )
    )
  )

  const loaded = yield* Effect.forEach(Record.toEntries(settings.packages), ([name, pkg]) => {
    if (pkg.module === undefined) return Effect.succeed(Option.none<Extension.RpcEntry>())

    return load(name, pkg.module).pipe(
      Effect.flatMap((extension) => extension.rpcs(pkg.config)),
      Effect.catch((error) =>
        Effect.logWarning("couldn't register package RPCs").pipe(
          Effect.annotateLogs({ package: name, reason: error.message }),
          Effect.as(Option.none<Extension.RpcEntry>())
        )
      )
    )
  })

  return Array.getSomes(loaded)
})
