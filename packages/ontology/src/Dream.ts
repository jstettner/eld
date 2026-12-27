import { Clock, Effect, FileSystem, Option, Path, Schema } from "effect"
import { Time } from "eld"
import * as FileError from "eld/FileError"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import { homedir } from "node:os"
import { isAbsolute, relative, resolve } from "node:path"
import * as Graph from "./Graph.ts"
import * as Note from "./Note.ts"
import * as Overview from "./Overview.ts"
import { checkpoint, Commit, git, gitRaw, isRepo, message, NotAVault, VaultError, vaultOf } from "./Vault.ts"

export const DeleteTarget = Schema.NonEmptyString.pipe(Schema.brand("DreamDeleteTarget"))

export type DeleteTarget = typeof DeleteTarget.Type

const RelativeTarget = Schema.String.pipe(Schema.brand("DreamRelativeTarget"))

class OutsideWorktree extends Schema.TaggedError<OutsideWorktree>()("OutsideWorktree", { worktree: Directory }) {
  override get message(): string {
    return `can delete only notes inside ${this.worktree}`
  }
}

class NotNote extends Schema.TaggedError<NotNote>()("NotNote", { path: RelativeTarget }) {
  override get message(): string {
    return `only .md notes can be retired (${this.path})`
  }
}

class Missing extends Schema.TaggedError<Missing>()("Missing", { path: RelativeTarget }) {
  override get message(): string {
    return `no note at ${this.path}`
  }
}

class NotFile extends Schema.TaggedError<NotFile>()("NotFile", { path: RelativeTarget }) {
  override get message(): string {
    return `${this.path} is not a regular file`
  }
}

class DeleteRefused extends Schema.TaggedError<DeleteRefused>()("DeleteRefused", {
  reason: Schema.Union([OutsideWorktree, NotNote, Missing, NotFile])
}) {
  override get message(): string {
    return this.reason.message
  }
}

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

const notes = Effect.fn("Dream.notes")(function*(root: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  const files = yield* fs.readDirectory(root, { recursive: true }).pipe(Effect.mapError(FileError.unreadable(root)))
  const markdown = files.filter((file) => file.endsWith(".md") && !file.startsWith(".") && !file.includes("/."))

  return yield* Effect.forEach(markdown.toSorted(), (file) =>
    fs.readFileString(path.join(root, file)).pipe(
      Effect.map((text) => ({ path: Note.Path.make(file), text: Note.Text.make(text) })),
      Effect.mapError(FileError.unreadable(file))
    ))
})

export const start = Effect.fn("Dream.start")(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const home = yield* Home
  const vault = yield* vaultOf
  const id = yield* runId

  if (!(yield* isRepo(vault))) return yield* new VaultError({ reason: new NotAVault({ vault }) })

  yield* checkpoint(vault, message(`vault: live tree before dream ${id}`))

  const baseline = Commit.make(yield* git(vault, ["rev-parse", "HEAD"]))
  const directory = Directory.make(path.join(home.root, "dream", id))
  const worktree = Directory.make(path.join(directory, "vault"))

  yield* fs.makeDirectory(directory, { recursive: true }).pipe(Effect.mapError(FileError.unwritable(directory)))
  yield* git(vault, ["worktree", "add", "-q", "-b", `dream/${id}`, worktree, baseline])

  const run: Run = { id, vault, directory, worktree, report: File.make(path.join(directory, "report.md")), baseline }
  const loaded = yield* notes(worktree)
  const table = Overview.table(Overview.rows(loaded))
  const health = Graph.tagHealth(loaded, Time.EpochMillis.make(yield* Clock.currentTimeMillis))
  const overview = Option.match(health, { onNone: () => table, onSome: (section) => `${table}\n\n${section}` })

  return { run, overview }
})

const decodeNotePath = Schema.decodeUnknownOption(Note.Path)

const outside = (root: Directory, full: File): boolean => {
  const rel = relative(root, full)

  return rel === "" || rel.startsWith("..") || isAbsolute(rel) || rel.split("/").some((part) => part.startsWith("."))
}

export const remove = Effect.fn("Dream.remove")(function*(run: Run, target: DeleteTarget) {
  const fs = yield* FileSystem.FileSystem
  const expanded = target.replace(/^@/, "").replace(/^~(?=\/|$)/, homedir())
  const canonicalRoot = Directory.make(yield* fs.realPath(run.worktree).pipe(Effect.orElseSucceed(() => run.worktree)))
  const resolved = File.make(resolve(canonicalRoot, expanded))

  if (outside(canonicalRoot, resolved)) {
    return yield* new DeleteRefused({ reason: new OutsideWorktree({ worktree: run.worktree }) })
  }

  const rel = relative(canonicalRoot, resolved)
  const notePath = decodeNotePath(rel)

  if (Option.isNone(notePath)) {
    return yield* new DeleteRefused({ reason: new NotNote({ path: RelativeTarget.make(rel) }) })
  }

  const exists = yield* fs.exists(resolved).pipe(Effect.mapError(FileError.unreadable(resolved)))

  if (!exists) return yield* new DeleteRefused({ reason: new Missing({ path: RelativeTarget.make(rel) }) })

  const canonicalTarget = File.make(yield* fs.realPath(resolved).pipe(Effect.mapError(FileError.unreadable(resolved))))

  if (outside(canonicalRoot, canonicalTarget)) {
    return yield* new DeleteRefused({ reason: new OutsideWorktree({ worktree: run.worktree }) })
  }

  const info = yield* fs.stat(canonicalTarget).pipe(Effect.mapError(FileError.unreadable(canonicalTarget)))

  if (info.type !== "File") {
    return yield* new DeleteRefused({ reason: new NotFile({ path: RelativeTarget.make(rel) }) })
  }

  yield* fs.remove(resolved).pipe(Effect.mapError(FileError.unwritable(resolved)))

  return notePath.value
})

const isRunId = Schema.is(RunId)

const staleRuns = (entries: ReadonlyArray<string>, keep: typeof RunId.Type): ReadonlyArray<typeof RunId.Type> =>
  entries.filter((entry): entry is typeof RunId.Type => isRunId(entry) && entry !== keep)

const staleBranches = (output: string, keep: typeof RunId.Type): ReadonlyArray<string> =>
  output.split("\n").map((line) => line.trim()).filter((branch) => {
    if (!branch.startsWith("dream/")) return false

    const id = branch.slice("dream/".length)

    return isRunId(id) && id !== keep
  })

const prune = Effect.fn("Dream.prune")(function*(run: Run) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = path.dirname(run.directory)
  const entries = yield* fs.readDirectory(root).pipe(Effect.mapError(FileError.unreadable(root)))

  yield* Effect.forEach(staleRuns(entries, run.id), (id) => {
    const dir = path.join(root, id)

    return fs.remove(dir, { recursive: true }).pipe(Effect.mapError(FileError.unwritable(dir)))
  })

  yield* git(run.vault, ["worktree", "prune"])

  const branches = yield* git(run.vault, ["branch", "--list", "dream/*", "--format=%(refname:short)"])

  yield* Effect.forEach(staleBranches(branches, run.id), (branch) => git(run.vault, ["branch", "-D", branch]))
})

const changedFiles = (output: string): ReadonlyArray<Note.Path> =>
  output.split("\0").flatMap((entry) => Option.toArray(decodeNotePath(entry)))

export const finish = Effect.fn("Dream.finish")(function*(run: Run) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  yield* git(run.worktree, ["add", "-A"])

  const changed = (yield* git(run.worktree, ["status", "--porcelain"])) !== ""

  if (changed) yield* git(run.worktree, ["commit", "-q", "-m", `dream: ${run.id}`])

  const patch = File.make(path.join(run.directory, "changes.patch"))

  yield* git(run.vault, ["diff", "--binary", `--output=${patch}`, run.baseline, `dream/${run.id}`])

  const files = changedFiles(yield* gitRaw(run.vault, ["diff", "-z", "--name-only", run.baseline, `dream/${run.id}`]))

  yield* git(run.vault, ["worktree", "remove", "--force", run.worktree])
  yield* prune(run)

  const reported = yield* fs.exists(run.report).pipe(Effect.mapError(FileError.unreadable(run.report)))

  return { patch, files, reported }
})
