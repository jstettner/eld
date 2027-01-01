import { Effect, FileSystem, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import * as FileError from "eld/FileError"
import { Home } from "eld/Home"
import { Directory } from "eld/Paths"

const GitCommand = Schema.NonEmptyString.pipe(Schema.brand("GitCommand"))

const ExitCode = Schema.Int.pipe(Schema.brand("ExitCode"))

class GitFailed extends Schema.TaggedError<GitFailed>()("GitFailed", {
  command: GitCommand,
  exitCode: ExitCode
}) {
  override get message(): string {
    return `\`git ${this.command}\` failed with exit code ${this.exitCode}`
  }
}

export class NotAVault extends Schema.TaggedError<NotAVault>()("NotAVault", { vault: Directory }) {
  override get message(): string {
    return `${this.vault} isn't a git repository, so there's nothing to dream on safely`
  }
}

export class VaultError extends Schema.TaggedError<VaultError>()("VaultError", {
  reason: Schema.Union([GitFailed, NotAVault])
}) {
  override get message(): string {
    return this.reason.message
  }
}

export const Commit = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40,64}$/)).pipe(Schema.brand("Commit"))

export type Commit = typeof Commit.Type

const gitFailed = (args: ReadonlyArray<string>, exitCode: typeof ExitCode.Type) =>
  new VaultError({
    reason: new GitFailed({ command: GitCommand.make(args.join(" ")), exitCode })
  })

export const gitRaw = Effect.fn("Vault.gitRaw")(function*(cwd: Directory, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const handle = yield* spawner.spawn(ChildProcess.make("git", ["-C", cwd, ...args]))

  const [output, exitCode] = yield* Effect.all(
    [handle.stdout.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
    { concurrency: "unbounded" }
  )

  return exitCode === 0 ? output : yield* gitFailed(args, ExitCode.make(exitCode))
}, (effect, _cwd, args) =>
  effect.pipe(
    Effect.scoped,
    Effect.catchTag("PlatformError", () => Effect.fail(gitFailed(args, ExitCode.make(-1))))
  ))

export const git = Effect.fn("Vault.git")(function*(cwd: Directory, args: ReadonlyArray<string>) {
  return (yield* gitRaw(cwd, args)).trim()
})

export const vaultOf = Effect.gen(function*() {
  const path = yield* Path.Path
  const home = yield* Home

  return Directory.make(path.join(home.cwd, "ontology"))
})

const CommitMessage = Schema.NonEmptyString.pipe(Schema.brand("VaultCommitMessage"))

export const message = (text: string) => CommitMessage.make(text)

export const isRepo = Effect.fn("Vault.isRepo")(function*(vault: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  return yield* fs.exists(path.join(vault, ".git")).pipe(Effect.mapError(FileError.unreadable(vault)))
})

export const checkpoint = Effect.fn("Vault.checkpoint")(function*(vault: Directory, text: typeof CommitMessage.Type) {
  yield* git(vault, ["add", "-A"])

  const dirty = (yield* git(vault, ["status", "--porcelain"])) !== ""

  if (dirty) yield* git(vault, ["commit", "-q", "-m", text])
})

export const beforeRun = Effect.fn("Vault.beforeRun")(function*() {
  const vault = yield* vaultOf

  if (yield* isRepo(vault)) yield* checkpoint(vault, message("vault: live tree before a run"))
})

export const afterRun = Effect.fn("Vault.afterRun")(function*() {
  const vault = yield* vaultOf

  if (yield* isRepo(vault)) yield* checkpoint(vault, message("vault: changes after a run"))
})
