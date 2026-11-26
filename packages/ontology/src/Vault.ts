import { Effect, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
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

const gitFailed = (args: ReadonlyArray<string>, exitCode: number) =>
  new VaultError({
    reason: new GitFailed({ command: GitCommand.make(args.join(" ")), exitCode: ExitCode.make(exitCode) })
  })

export const git = Effect.fn("Vault.git")(function*(cwd: string, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const handle = yield* spawner.spawn(ChildProcess.make("git", ["-C", cwd, ...args]))

  const [output, exitCode] = yield* Effect.all(
    [handle.stdout.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
    { concurrency: "unbounded" }
  )

  return exitCode === 0 ? output.trim() : yield* gitFailed(args, exitCode)
}, (effect, _cwd, args) =>
  effect.pipe(
    Effect.scoped,
    Effect.catchTag("PlatformError", () => Effect.fail(gitFailed(args, -1)))
  ))

export const vaultOf = Effect.gen(function*() {
  const path = yield* Path.Path
  const home = yield* Home

  return Directory.make(path.join(home.cwd, "ontology"))
})
