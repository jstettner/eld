import { getAgentDir } from "@earendil-works/pi-coding-agent"
import { Clock, Effect, FileSystem, Option, Path, Redacted, Schema } from "effect"
import { Extension, Time, Trigger } from "eld"
import * as FileError from "eld/FileError"
import { Home } from "eld/Home"
import { Directory } from "eld/Paths"
import * as Archive from "./Archive.ts"
import * as BackupError from "./BackupError.ts"
import * as Config from "./Config.ts"
import * as Repo from "./Repo.ts"
import * as Run from "./Run.ts"

const Reason = Schema.String.pipe(Schema.brand("BackupFailure"))

const BACKUP_NAME = Extension.Name.make("backup")

export const LastRun = Schema.TaggedUnion({
  Succeeded: { at: Time.EpochMillis, outcome: Repo.Outcome },
  Failed: { at: Time.EpochMillis, reason: Reason }
})

export type LastRun = typeof LastRun.Type

const lastJson = Schema.fromJsonString(LastRun)

const now = Clock.currentTimeMillis.pipe(Effect.map(Time.EpochMillis.make))

export const plan = (backup: Config.Config, last: Option.Option<LastRun>, at: Time.EpochMillis): Trigger.Plan =>
  Option.match(last, {
    onNone: () => Trigger.Plan.cases.Run.make({}),
    onSome: (previous) => Trigger.plan(Trigger.Trigger.cases.Every.make({ minutes: backup.every }), previous.at, at)
  })

const authorization = (backup: Config.Config): Run.Environment =>
  Option.match(Option.fromNullishOr(backup.token), {
    onNone: () => ({ GIT_TERMINAL_PROMPT: "0" }),
    onSome: (token) => ({
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `http.${backup.to}.extraHeader`,
      GIT_CONFIG_VALUE_0: Redacted.make(
        `Authorization: Basic ${Buffer.from(`x-access-token:${Redacted.value(token)}`).toString("base64")}`
      )
    })
  })

const placeOf = (cwd: Directory, join: (...parts: Array<string>) => string) => ({
  repo: Directory.make(join(cwd, ".eld-backup", "repo")),
  last: join(cwd, ".eld-backup", "last.json")
})

export const last = Effect.fn("Backup.last")(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home

  return yield* fs.readFileString(placeOf(home.cwd, path.join).last).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(lastJson)),
    Effect.option
  )
})

const record = Effect.fn("Backup.record")(function*(run: LastRun) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home
  const file = placeOf(home.cwd, path.join).last

  yield* fs.makeDirectory(path.dirname(file), { recursive: true }).pipe(
    Effect.andThen(fs.writeFileString(file, yield* Schema.encodeEffect(lastJson)(run).pipe(Effect.orDie))),
    Effect.mapError(FileError.unwritable(file))
  )
})

const clone = Effect.fn("Backup.clone")(function*(backup: Config.Config, repo: Directory, env: Run.Environment) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  if (!(yield* fs.exists(path.join(repo, ".git")).pipe(Effect.orElseSucceed(() => false)))) {
    yield* fs.makeDirectory(path.dirname(repo), { recursive: true }).pipe(Effect.mapError(FileError.unwritable(repo)))
    yield* Run.succeed("git", ["clone", "-q", backup.to, repo], env)
  }

  if ((yield* Run.exitCode("git", ["-C", repo, "rev-parse", "--verify", "-q", "HEAD"])) !== 0) {
    yield* Run.succeed("git", ["-C", repo, "symbolic-ref", "HEAD", "refs/heads/main"])
  }
})

const backUp = Effect.fn("Backup.backUp")(function*(backup: Config.Config, agentDir: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home
  const { repo } = placeOf(home.cwd, path.join)
  const env = authorization(backup)

  const staging = Directory.make(
    yield* fs.makeTempDirectoryScoped({ prefix: "eld-backup-" }).pipe(
      Effect.mapError(FileError.unwritable("a temporary folder"))
    )
  )

  const manifest = yield* Archive.stage(staging, agentDir)

  yield* clone(backup, repo, env)

  const outcome = yield* Repo.apply(staging, repo, manifest, yield* now)

  yield* Repo.push(repo, env)

  return outcome
}, Effect.scoped)

const loadConfig = Effect.fn("Backup.loadConfig")(function*() {
  return yield* Effect.fromOption(yield* Extension.config(BACKUP_NAME, Config.Config)).pipe(
    Effect.mapError(BackupError.notConfigured)
  )
})

export const runConfig = Effect.fn("Backup.runConfig")(function*(
  backup: Config.Config,
  agentDir: Directory = Directory.make(getAgentDir())
) {
  return yield* backUp(backup, agentDir).pipe(
    Effect.tap((outcome) => Effect.flatMap(now, (at) => record(LastRun.cases.Succeeded.make({ at, outcome })))),
    Effect.tapError((error) =>
      Effect.flatMap(now, (at) => record(LastRun.cases.Failed.make({ at, reason: Reason.make(error.message) })))
    )
  )
})

export const run = Effect.fn("Backup.run")(function*(agentDir: Directory = Directory.make(getAgentDir())) {
  const backup = yield* loadConfig()

  return yield* runConfig(backup, agentDir)
})

export const status = Effect.fn("Backup.status")(function*() {
  const backup = yield* loadConfig()
  const previous = yield* last()

  return { backup, last: previous, next: plan(backup, previous, yield* now) }
})

export const summary = (previous: Option.Option<LastRun>): string =>
  Option.match(previous, {
    onNone: () => "never",
    onSome: LastRun.match({
      Succeeded: ({ at, outcome }) =>
        `${new Date(at).toISOString()}, ${
          Repo.Outcome.match(outcome, { Unchanged: () => "nothing changed", Committed: () => "saved changes" })
        }`,
      Failed: ({ at, reason }) => `${new Date(at).toISOString()}, failed: ${reason}`
    })
  })
