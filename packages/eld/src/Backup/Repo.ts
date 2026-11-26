import { Effect, FileSystem, Path, Schema } from "effect"
import * as FileError from "../FileError.ts"
import type { Directory } from "../Paths.ts"
import type * as Time from "../Time.ts"
import * as Archive from "./Archive.ts"
import * as Run from "./Run.ts"

const SNAPSHOT = "snapshot"

const AUTHOR = ["-c", "user.name=eld backup", "-c", "user.email=eld-backup@localhost"]

export const Outcome = Schema.TaggedUnion({
  Unchanged: {},
  Committed: {}
})

export type Outcome = typeof Outcome.Type

const branchesOf = (extra: Archive.Extra) => `refs/heads/${extra.package}/${extra.name}/*`

export const apply = Effect.fn("Repo.apply")(function*(
  staged: Directory,
  repo: Directory,
  manifest: Archive.Manifest,
  at: Time.EpochMillis
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const snapshot = path.join(repo, SNAPSHOT)
  const git = (...args: Array<string>) => Run.succeed("git", ["-C", repo, ...args])

  yield* fs.remove(snapshot, { recursive: true, force: true }).pipe(Effect.mapError(FileError.unwritable(snapshot)))
  yield* fs.copy(staged, snapshot).pipe(Effect.mapError(FileError.unwritable(snapshot)))

  yield* Effect.forEach(manifest.extras.filter((extra) => extra.history), (extra) =>
    Effect.gen(function*() {
      const bundle = path.join(snapshot, Archive.EXTRA, Archive.bundleOf(extra))

      yield* git("fetch", "-q", "--force", bundle, `refs/heads/*:${branchesOf(extra)}`)
      yield* fs.remove(bundle).pipe(Effect.mapError(FileError.unwritable(bundle)))
    }))

  yield* git("add", "-A", SNAPSHOT)

  if ((yield* Run.exitCode("git", ["-C", repo, "diff", "--cached", "--quiet"])) === 0) {
    return Outcome.cases.Unchanged.make({})
  }

  yield* git(...AUTHOR, "commit", "-q", "-m", `backup: ${new Date(at).toISOString()}`)

  return Outcome.cases.Committed.make({})
})

export const push = Effect.fn("Repo.push")(function*(repo: Directory, env: Run.Environment) {
  yield* Run.succeed("git", ["-C", repo, "push", "-q", "origin", "--all"], env)
})
