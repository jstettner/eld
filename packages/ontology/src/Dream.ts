import { Clock, Effect, FileSystem, Path, Schema } from "effect"
import * as FileError from "eld/FileError"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import * as Overview from "./Overview.ts"
import { Commit, git, NotAVault, VaultError, vaultOf } from "./Vault.ts"

const RunId = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}-\d{6}$/)).pipe(Schema.brand("DreamRunId"))

export const Run = Schema.Struct({
  id: RunId,
  vault: Directory,
  directory: Directory,
  worktree: Directory,
  report: File,
  baseline: Commit
}).annotate({ identifier: "DreamRun" })

export type Run = typeof Run.Type

const runId = Clock.currentTimeMillis.pipe(
  Effect.map((now) => RunId.make(new Date(now).toISOString().slice(0, 19).replace("T", "-").replaceAll(":", "")))
)

const notes = Effect.fn("Dream.notes")(function*(root: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  const files = yield* fs.readDirectory(root, { recursive: true }).pipe(Effect.mapError(FileError.unreadable(root)))
  const markdown = files.filter((file) => file.endsWith(".md") && !file.startsWith(".") && !file.includes("/."))

  return yield* Effect.forEach(markdown.toSorted(), (file) =>
    fs.readFileString(path.join(root, file)).pipe(
      Effect.map((text) => ({ path: Overview.NotePath.make(file), text: Overview.NoteText.make(text) })),
      Effect.mapError(FileError.unreadable(file))
    ))
})

export const start = Effect.fn("Dream.start")(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home
  const vault = yield* vaultOf
  const id = yield* runId

  const isRepo = yield* fs.exists(path.join(vault, ".git")).pipe(Effect.mapError(FileError.unreadable(vault)))

  if (!isRepo) return yield* new VaultError({ reason: new NotAVault({ vault }) })

  yield* git(vault, ["add", "-A"])

  const dirty = (yield* git(vault, ["status", "--porcelain"])) !== ""

  if (dirty) yield* git(vault, ["commit", "-q", "-m", `vault: live tree before dream ${id}`])

  const baseline = Commit.make(yield* git(vault, ["rev-parse", "HEAD"]))
  const directory = Directory.make(path.join(home.root, "dream", id))
  const worktree = Directory.make(path.join(directory, "vault"))

  yield* fs.makeDirectory(directory, { recursive: true }).pipe(Effect.mapError(FileError.unwritable(directory)))
  yield* git(vault, ["worktree", "add", "-q", "-b", `dream/${id}`, worktree, baseline])

  const run: Run = { id, vault, directory, worktree, report: File.make(path.join(directory, "report.md")), baseline }
  const overview = Overview.table(Overview.rows(yield* notes(worktree)))

  return { run, overview }
})

export const finish = Effect.fn("Dream.finish")(function*(run: Run) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  yield* git(run.worktree, ["add", "-A"])

  const changed = (yield* git(run.worktree, ["status", "--porcelain"])) !== ""

  if (changed) yield* git(run.worktree, ["commit", "-q", "-m", `dream: ${run.id}`])

  const patch = File.make(path.join(run.directory, "changes.patch"))

  yield* git(run.vault, ["diff", "--binary", `--output=${patch}`, run.baseline, `dream/${run.id}`])

  const names = yield* git(run.vault, ["diff", "--name-only", run.baseline, `dream/${run.id}`])

  yield* git(run.vault, ["worktree", "remove", "--force", run.worktree])

  const reported = yield* fs.exists(run.report).pipe(Effect.mapError(FileError.unreadable(run.report)))

  const files = names.split("\n").flatMap((line) => (line === "" ? [] : [Overview.NotePath.make(line)]))

  return { patch, files, reported }
})
