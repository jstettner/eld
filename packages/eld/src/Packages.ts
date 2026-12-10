import { Clock, Effect, FileSystem, Option, Path, Record, Result, Schedule, Schema, Semaphore } from "effect"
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

const SessionIssue = Schema.NonEmptyString.pipe(Schema.brand("PackageSessionIssue"))

class BadSession extends Schema.TaggedError<BadSession>()("BadSession", {
  package: Extension.Name,
  issue: SessionIssue
}) {
  override get message(): string {
    return `${this.package}: ${this.issue}`
  }
}

export class NoChannel extends Schema.TaggedError<NoChannel>()("NoChannel", {}) {
  override get message(): string {
    return "eld.json has no channel package to send through"
  }
}

const ChannelModule = Schema.Struct({ default: Schema.declare(Extension.isExtension) })

const SensorModule = Schema.Struct({ default: Schema.declare(Extension.isSensor) })

const decodeChannel = Schema.decodeUnknownOption(ChannelModule)

const decodeSensor = Schema.decodeUnknownOption(SensorModule)

const Loaded = Schema.TaggedUnion({
  Channel: { extension: Schema.declare(Extension.isExtension) },
  Sensor: { sensor: Schema.declare(Extension.isSensor) }
})

const checkName = (module: File, expected: Extension.Name, actual: Extension.Name) =>
  actual === expected
    ? Effect.void
    : Effect.fail(new LoadError({ module, reason: new NameMismatch({ expected, actual }) }))

const load = Effect.fn("Packages.load")(function*(name: Extension.Name, source: Settings.ResourcePath) {
  const path = yield* Path.Path
  const home = yield* Home
  const module = File.make(path.resolve(home.root, source))

  const imported = yield* Effect.tryPromise({
    try: () => import(pathToFileURL(module).href),
    catch: (cause) => new LoadError({ module, reason: new NotLoadable({ cause }) })
  })

  const channel = decodeChannel(imported)

  if (Option.isSome(channel)) {
    yield* checkName(module, name, channel.value.default.name)

    return Loaded.cases.Channel.make({ extension: channel.value.default })
  }

  const sensor = decodeSensor(imported)

  if (Option.isSome(sensor)) {
    yield* checkName(module, name, sensor.value.default.name)

    return Loaded.cases.Sensor.make({ sensor: sensor.value.default })
  }

  return yield* new LoadError({ module, reason: new NotAnExtension({}) })
})

export const redact = Effect.fn("Packages.redact")(function*(name: Extension.Name, pkg: Settings.Package) {
  if (pkg.module === undefined) return pkg.config

  const loaded = yield* load(name, pkg.module)

  return yield* Loaded.match(loaded, {
    Channel: ({ extension }) => extension.redact(pkg.config),
    Sensor: ({ sensor }) => sensor.redact(pkg.config)
  })
})

const notesFor = Effect.fn("Packages.notesFor")(function*(
  session: Job.SessionName,
  about: ReadonlyArray<Signal.Subject> = []
) {
  const files = yield* Effect.context<FileSystem.FileSystem | Path.Path | Home>()

  const notes: Extension.Notes = {
    note: (thread, text) => ThreadFiles.note(session, thread, text, about).pipe(Effect.provide(files))
  }

  return notes
})

const commandOf = (message: Thread.Message) => message.images.length > 0 ? Option.none() : Command.parse(message.text)

const resolveTarget = (settings: Settings.Settings, pkg: Extension.Name, name: Job.SessionName) =>
  Result.match(Settings.resolveSession(settings, name), {
    onSuccess: Effect.succeed,
    onFailure: (issue) => Effect.fail(new BadSession({ package: pkg, issue: SessionIssue.make(issue) }))
  })

const runChannel = Effect.fn("Packages.runChannel")(function*(
  name: Extension.Name,
  pkg: Settings.Package,
  extension: Extension.Extension,
  storage: Directory,
  settings: Settings.Settings
) {
  const pi = yield* Pi
  const path = yield* Path.Path
  const home = yield* Home

  if (pkg.session === undefined) {
    return yield* new BadSession({
      package: name,
      issue: SessionIssue.make("channel package requires a session in eld.json")
    })
  }

  const sessionName = pkg.session
  const session = yield* resolveTarget(settings, name, sessionName)

  const group = yield* Option.match(Option.fromNullishOr(pkg.groupSession), {
    onNone: () => Effect.succeed(Option.none<{ readonly name: Job.SessionName; readonly session: Settings.Session }>()),
    onSome: (groupName) =>
      Effect.map(resolveTarget(settings, name, groupName), (found) => Option.some({ name: groupName, session: found }))
  })

  const files = yield* Effect.context<FileSystem.FileSystem | Path.Path | Home>()
  const locks = new Map<string, Semaphore.Semaphore>()

  const lockFor = (targetSession: Job.SessionName, thread: Thread.Name): Semaphore.Semaphore => {
    const key = `${targetSession}/${thread}`
    const existing = locks.get(key)

    if (existing !== undefined) return existing

    const made = Semaphore.makeUnsafe(1)

    locks.set(key, made)

    return made
  }

  const person = Settings.personOf(settings)

  const workspaceFor = (thread: Thread.Name) => Directory.make(path.join(home.root, "workspaces", thread))

  const chatWith = (thread: Thread.Name, groupInfo: Option.Option<Environment.Group>) =>
    Environment.Run.cases.Chat.make({
      listener: extension.name,
      thread,
      channel: Option.getOrUndefined(extension.channel),
      group: Option.getOrUndefined(groupInfo)
    })

  const answer = (
    targetSession: Job.SessionName,
    target: Settings.Session,
    chat: Environment.Chat,
    message: Thread.Message,
    commands: Thread.Commands,
    onEvent: Option.Option<Thread.TurnObserver>
  ) =>
    Option.match(commands === "allowed" ? commandOf(message) : Option.none(), {
      onNone: () => pi.turn(targetSession, target, chat, person, message, onEvent),
      onSome: Command.Command.match({
        New: () => pi.fresh(targetSession, chat.thread).pipe(Effect.as(Command.started)),
        Status: () => pi.status(targetSession, target, chat, person).pipe(Effect.map(Command.describe)),
        Compact: () =>
          pi.compact(targetSession, target, chat, person).pipe(
            Effect.tap(() => ThreadFiles.markCompacted(targetSession, chat.thread).pipe(Effect.provide(files))),
            Effect.map(Command.compacted)
          )
      })
    })

  const eld: Extension.Eld = {
    ...(yield* notesFor(sessionName)),
    storage,
    ...(yield* Extension.signals(extension.name)),
    steer: (thread, message) =>
      Option.isSome(commandOf(message))
        ? Effect.succeed(Thread.Steered.make(false))
        : ThreadFiles.waiting(sessionName, thread).pipe(
          Effect.provide(files),
          Effect.orElseSucceed(() => true),
          Effect.flatMap((sentSince) =>
            sentSince ? Effect.succeed(Thread.Steered.make(false)) : pi.steer(sessionName, thread, message)
          )
        ),
    turn: (thread, message, onEvent) =>
      lockFor(sessionName, thread).withPermits(1)(
        answer(sessionName, session, chatWith(thread, Option.none()), message, "allowed", onEvent)
      ),
    groupTurn: (request, onEvent) =>
      Option.match(group, {
        onNone: () => Effect.fail(new Extension.NoGroupSession({ extension: extension.name })),
        onSome: ({ name: groupName, session: target }) =>
          lockFor(groupName, request.thread).withPermits(1)(
            answer(
              groupName,
              target,
              chatWith(
                request.thread,
                Option.some({ members: request.members, workspace: workspaceFor(request.thread) })
              ),
              request.message,
              request.commands,
              onEvent
            )
          )
      }),
    groupSteer: (thread, message) =>
      Option.match(group, {
        onNone: () => Effect.succeed(Thread.Steered.make(false)),
        onSome: ({ name: groupName }) =>
          Option.isSome(commandOf(message))
            ? Effect.succeed(Thread.Steered.make(false))
            : pi.steer(groupName, thread, message)
      }),
    hear: (thread, text) =>
      Option.match(group, {
        onNone: () => Effect.void,
        onSome: ({ name: groupName }) => ThreadFiles.hear(groupName, thread, text).pipe(Effect.provide(files))
      })
  }

  const compactIdle = (
    targetSession: Job.SessionName,
    target: Settings.Session,
    chatFor: (thread: Thread.Name) => Environment.Chat,
    idle: Time.Minutes
  ) =>
    Effect.gen(function*() {
      const now = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

      yield* Effect.forEach(yield* ThreadFiles.threads(targetSession), (thread) =>
        Effect.gen(function*() {
          const last = yield* ThreadFiles.activity(targetSession, thread)
          const compacted = yield* ThreadFiles.compactedAt(targetSession, thread)

          if (Option.isNone(last) || !Idle.due(last.value, compacted, idle, now)) return

          const lock = lockFor(targetSession, thread)

          const outcome = yield* lock.withPermits(1)(
            pi.compact(targetSession, target, chatFor(thread), person).pipe(
              Effect.tap(() => ThreadFiles.markCompacted(targetSession, thread))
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
    yield* compactIdle(sessionName, session, (thread) => chatWith(thread, Option.none()), session.compactAfterIdle)
      .pipe(
        Effect.repeat(Schedule.spaced("10 minutes")),
        Effect.forkScoped
      )
  }

  if (
    Option.isSome(group) && group.value.session.compactAfterIdle !== undefined && group.value.name !== sessionName
  ) {
    yield* compactIdle(
      group.value.name,
      group.value.session,
      (thread) => chatWith(thread, Option.some({ members: [], workspace: workspaceFor(thread) })),
      group.value.session.compactAfterIdle
    ).pipe(
      Effect.repeat(Schedule.spaced("10 minutes")),
      Effect.forkScoped
    )
  }

  yield* Effect.logInfo("listener started").pipe(Effect.annotateLogs({ listener: extension.name }))
  yield* extension.run(pkg.config, eld)
})

const run = Effect.fn("Packages.run")(function*(
  name: Extension.Name,
  pkg: Settings.Package,
  source: Settings.ResourcePath,
  settings: Settings.Settings
) {
  const fs = yield* FileSystem.FileSystem
  const loaded = yield* load(name, source)
  const storage = yield* Extension.storage(name)

  yield* fs.makeDirectory(storage, { recursive: true }).pipe(Effect.mapError(FileError.unwritable(storage)))

  yield* Loaded.match(loaded, {
    Channel: ({ extension }) => runChannel(name, pkg, extension, storage, settings),
    Sensor: ({ sensor }) =>
      Effect.logInfo("sensor started").pipe(
        Effect.annotateLogs({ sensor: sensor.name }),
        Effect.andThen(Extension.signals(sensor.name)),
        Effect.flatMap((signals) => sensor.run(pkg.config, { storage, ...signals }))
      )
  })
})

export const start = Effect.fn("Packages.start")(function*(settings: Settings.Settings) {
  const entries = Record.toEntries(settings.packages).flatMap(([name, pkg]) =>
    pkg.module === undefined ? [] : [{ name, pkg, source: pkg.module }]
  )

  yield* Effect.forEach(entries, ({ name, pkg, source }) =>
    run(name, pkg, source, settings).pipe(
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
  const found = Record.toEntries(settings.packages).find(([, pkg]) =>
    pkg.module !== undefined && pkg.session !== undefined
  )

  if (found === undefined) return yield* new NoChannel({})

  const [name, pkg] = found

  if (pkg.module === undefined || pkg.session === undefined) return yield* new NoChannel({})

  const loaded = yield* load(name, pkg.module)

  if (!Loaded.guards.Channel(loaded)) return yield* new NoChannel({})

  return { extension: loaded.extension, pkg, session: pkg.session }
})

export const send = Effect.fn("Packages.send")(function*(
  to: Option.Option<Extension.Recipient>,
  text: Thread.Text,
  about: ReadonlyArray<Signal.Subject>
) {
  const settings = yield* SettingsFile.read()
  const { extension, pkg, session } = yield* channelOf(settings)
  const decisions = yield* DecisionFiles.all()

  yield* Effect.forEach(about, (subject) =>
    Option.match(Decision.repeat(decisions, subject), {
      onNone: () => Effect.void,
      onSome: (told) => Effect.fail(new Decision.Repeated({ subject, told: told.at }))
    }))

  yield* extension.send(pkg.config, yield* notesFor(session, about), to, text)

  const at = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

  yield* DecisionFiles.record(
    about.map((subject) =>
      Decision.Entry.cases.Decided.make({ subject, at, disposition: Decision.Disposition.cases.Told.make({}) })
    )
  )
})
