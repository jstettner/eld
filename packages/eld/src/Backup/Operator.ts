import { Clock, Effect, FileSystem, Option, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import * as FileError from "../FileError.ts"
import { Home } from "../Home.ts"
import { Directory } from "../Paths.ts"
import * as Agent from "../Service/Agent.ts"
import * as Launchd from "../Service/Launchd.ts"
import * as Time from "../Time.ts"
import * as Archive from "./Archive.ts"
import * as BackupError from "./BackupError.ts"
import * as Repo from "./Repo.ts"
import * as Run from "./Run.ts"
import { type Account, Setup } from "./Setup.ts"

const Reason = Schema.String.pipe(Schema.brand("BackupFailure"))

export const LastRun = Schema.TaggedUnion({
  Succeeded: { at: Time.EpochMillis, outcome: Repo.Outcome },
  Failed: { at: Time.EpochMillis, reason: Reason }
})

export type LastRun = typeof LastRun.Type

const setupJson = Schema.fromJsonString(Setup)

const lastJson = Schema.fromJsonString(LastRun)

const label = (account: Account) => Agent.Label.make(`eld.backup.${account}`)

const exportArgs = (account: Account, node: string, bin: string): ReadonlyArray<string> => [
  "-n",
  "-H",
  "-u",
  account,
  node,
  bin,
  "export"
]

const placeOf = (account: Account, operatorHome: Directory, join: (...parts: Array<string>) => string) => {
  const root = join(operatorHome, ".eld-backup", account)

  return {
    root: Directory.make(root),
    setup: join(root, "backup.json"),
    last: join(root, "last.json"),
    log: join(root, "backup.log"),
    repo: Directory.make(join(root, "repo"))
  }
}

const write = (file: string) => Effect.mapError(FileError.unwritable(file))

const now = Clock.currentTimeMillis.pipe(Effect.map(Time.EpochMillis.make))

const readSetup = Effect.fn("Operator.readSetup")(function*(account: Account) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const place = placeOf(account, (yield* Home).cwd, path.join)

  return yield* fs.readFileString(place.setup).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(setupJson)),
    Effect.mapError(() => BackupError.notEnabled(account))
  )
})

export const enable = Effect.fn("Operator.enable")(function*(setup: Setup) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const place = placeOf(setup.account, (yield* Home).cwd, path.join)

  if ((yield* Run.exitCode("sudo", ["-n", "-u", setup.account, "true"])) !== 0) {
    return yield* BackupError.notPermitted(setup.account)
  }

  if ((yield* Run.exitCode("git", ["ls-remote", setup.remote])) !== 0) {
    return yield* BackupError.unreachable(setup.remote)
  }

  yield* fs.makeDirectory(place.root, { recursive: true }).pipe(write(place.root))

  if (!(yield* fs.exists(place.repo).pipe(Effect.orElseSucceed(() => false)))) {
    yield* Run.succeed("git", ["clone", "-q", setup.remote, place.repo])
  }

  if ((yield* Run.exitCode("git", ["-C", place.repo, "rev-parse", "--verify", "-q", "HEAD"])) !== 0) {
    yield* Run.succeed("git", ["-C", place.repo, "symbolic-ref", "HEAD", "refs/heads/main"])
  }

  yield* fs.writeFileString(place.setup, yield* Schema.encodeEffect(setupJson)(setup).pipe(Effect.orDie)).pipe(
    write(place.setup)
  )

  const launch = yield* Schema.decodeEffect(Agent.Launch)({
    label: label(setup.account),
    bin: Launchd.bin,
    arguments: ["backup", "run", "--account", setup.account],
    schedule: Agent.Schedule.cases.Every.make({ minutes: setup.every }),
    cwd: place.root,
    log: place.log,
    environment: { PATH: yield* Launchd.searchPath }
  }).pipe(Effect.orDie)

  return { agent: yield* Launchd.load(launch), repo: place.repo, log: place.log }
})

const exportInto = Effect.fn("Operator.exportInto")(function*(account: Account, archive: string) {
  const fs = yield* FileSystem.FileSystem
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const args = exportArgs(account, process.execPath, Launchd.bin)

  const handle = yield* spawner.spawn(ChildProcess.make("sudo", args)).pipe(
    Effect.mapError(BackupError.notRun(["sudo", ...args]))
  )

  const [, code] = yield* Effect.all(
    [handle.stdout.pipe(Stream.run(fs.sink(archive))), handle.exitCode],
    { concurrency: "unbounded" }
  ).pipe(Effect.mapError(BackupError.notRun(["sudo", ...args])))

  if (code !== 0) return yield* BackupError.failed(["sudo", ...args], code)
}, Effect.scoped)

const record = Effect.fn("Operator.record")(function*(account: Account, last: LastRun) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const place = placeOf(account, (yield* Home).cwd, path.join)

  yield* fs.writeFileString(place.last, yield* Schema.encodeEffect(lastJson)(last).pipe(Effect.orDie)).pipe(
    Effect.mapError(FileError.unwritable(place.last))
  )
})

const backUp = Effect.fn("Operator.backUp")(function*(setup: Setup) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const place = placeOf(setup.account, (yield* Home).cwd, path.join)

  const work = yield* fs.makeTempDirectoryScoped({ prefix: "eld-backup-" }).pipe(
    Effect.mapError(FileError.unwritable("a temporary folder"))
  )

  const archive = path.join(work, "archive.tar")
  const staged = Directory.make(path.join(work, "staged"))

  yield* exportInto(setup.account, archive)
  yield* fs.makeDirectory(staged).pipe(Effect.mapError(FileError.unwritable(staged)))
  yield* Run.succeed("tar", ["-xf", archive, "-C", staged])

  const manifest = yield* Archive.read(staged)
  const outcome = yield* Repo.apply(staged, place.repo, manifest, yield* now)

  yield* Repo.push(place.repo)

  return outcome
}, Effect.scoped)

export const run = Effect.fn("Operator.run")(function*(account: Account) {
  const setup = yield* readSetup(account)

  return yield* backUp(setup).pipe(
    Effect.tap((outcome) =>
      Effect.flatMap(
        now,
        (at) => record(account, LastRun.cases.Succeeded.make({ at, outcome }))
      )
    ),
    Effect.tapError((error) =>
      Effect.flatMap(
        now,
        (at) => record(account, LastRun.cases.Failed.make({ at, reason: Reason.make(error.message) }))
      )
    )
  )
})

export const status = Effect.fn("Operator.status")(function*(account: Account) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const setup = yield* readSetup(account)
  const place = placeOf(account, (yield* Home).cwd, path.join)

  const last = yield* fs.readFileString(place.last).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(lastJson)),
    Effect.option
  )

  return { setup, last, scheduled: yield* Launchd.loaded(label(account)), repo: place.repo, log: place.log }
})

export const disable = Effect.fn("Operator.disable")((account: Account) => Launchd.unload(label(account)))

export const lastSummary = (last: Option.Option<LastRun>): string =>
  Option.match(last, {
    onNone: () => "never",
    onSome: LastRun.match({
      Succeeded: ({ at, outcome }) =>
        `${new Date(at).toISOString()}, ${
          Repo.Outcome.match(outcome, { Unchanged: () => "nothing changed", Committed: () => "saved changes" })
        }`,
      Failed: ({ at, reason }) => `${new Date(at).toISOString()}, failed: ${reason}`
    })
  })
