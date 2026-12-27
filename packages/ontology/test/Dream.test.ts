import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager
} from "@earendil-works/pi-coding-agent"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Path } from "effect"
import { Home } from "eld/Home"
import * as Dream from "../src/Dream.ts"
import * as DreamExtension from "../src/extension.ts"
import { sh, withVault } from "./vault.ts"

describe("Dream", () => {
  it.live("commits live edits before the dream, so they're in its baseline", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem

        yield* fs.writeFileString(`${vault}/people/Ben Hollis.md`, "# Ben Hollis\n\nAccountant at Hollis & Grant.\n")

        const { run } = yield* Dream.start()

        expect(sh(vault, "status", "--porcelain")).toBe("")
        expect(yield* fs.readFileString(`${run.worktree}/people/Ben Hollis.md`)).toContain("Hollis")
      })
    ))

  it.live("hands over an overview of every note", () =>
    withVault(() =>
      Effect.gen(function*() {
        const { overview } = yield* Dream.start()

        expect(overview).toContain("people/Ben Hollis.md")
      })
    ))

  it.live("saves the dream's edits as a patch and leaves the live vault as it was", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const { run } = yield* Dream.start()

        yield* fs.writeFileString(`${run.worktree}/people/Ben Hollis.md`, "# Ben Hollis\n\nAdvisor; consolidated.\n")

        const finished = yield* Dream.finish(run)

        expect(finished.files).toEqual(["people/Ben Hollis.md"])
        expect(yield* fs.readFileString(finished.patch)).toContain("+Advisor; consolidated.")
        expect(yield* fs.readFileString(`${vault}/people/Ben Hollis.md`)).toBe("# Ben Hollis\n\nAccountant.\n")
        expect(yield* fs.exists(run.worktree)).toBe(false)
        expect(sh(vault, "branch", "--list", `dream/${run.id}`)).toContain(run.id)
      })
    ))

  it.live("applies cleanly to the live vault after review", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const { run } = yield* Dream.start()

        yield* fs.writeFileString(`${run.worktree}/people/Ben Hollis.md`, "# Ben Hollis\n\nAdvisor; consolidated.\n")

        const finished = yield* Dream.finish(run)

        sh(vault, "apply", "--check", finished.patch)
      })
    ))

  it.live("finishes cleanly when created, modified, or deleted notes have non-ASCII filenames", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const modified = "tasks/Verify Taira’s signed CIIA.md"
        const retired = "people/José García.md"
        const created = "topics/Café — notes.md"

        sh(vault, "config", "core.quotePath", "true")
        yield* fs.makeDirectory(path.join(vault, "tasks"), { recursive: true })
        yield* fs.writeFileString(path.join(vault, modified), "# Verify Taira’s signed CIIA\n\nPending.\n")
        yield* fs.writeFileString(path.join(vault, retired), "# José García\n\nFormer vendor.\n")
        sh(vault, "add", "-A")
        sh(vault, "commit", "-q", "-m", "vault: add non-ASCII notes")

        const { run } = yield* Dream.start()

        yield* fs.writeFileString(path.join(run.worktree, modified), "# Verify Taira’s signed CIIA\n\nSigned.\n")
        yield* Dream.remove(run, Dream.DeleteTarget.make(retired))
        yield* fs.makeDirectory(path.join(run.worktree, "topics"), { recursive: true })
        yield* fs.writeFileString(path.join(run.worktree, created), "# Café — notes\n\nNotes.\n")

        const finished = yield* Dream.finish(run)

        expect(finished.files).toEqual([retired, modified, created])
        sh(vault, "apply", "--check", finished.patch)
      })
    ))

  it.live("preserves leading whitespace in changed note filenames", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const leading = " leading.md"

        const { run } = yield* Dream.start()

        yield* fs.writeFileString(path.join(run.worktree, leading), "# Leading space\n")

        const finished = yield* Dream.finish(run)

        expect(finished.files).toEqual([leading])
        sh(vault, "apply", "--check", finished.patch)
      })
    ))

  it.live("ignores non-markdown files in the worktree instead of failing finish", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const note = "people/Ben Hollis.md"

        const { run } = yield* Dream.start()

        yield* fs.writeFileString(path.join(run.worktree, ".DS_Store"), "finder metadata\n")
        yield* fs.writeFileString(path.join(run.worktree, "scratch.txt"), "scratch\n")
        yield* fs.writeFileString(path.join(run.worktree, note), "# Ben Hollis\n\nUpdated.\n")

        const finished = yield* Dream.finish(run)

        expect(finished.files).toEqual([note])
        sh(vault, "apply", "--check", finished.patch)
      })
    ))

  it.live("prunes older dream folders and branches once a new dream finishes", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const prior = "2026-11-25-080000"

        sh(vault, "branch", `dream/${prior}`)

        const { run } = yield* Dream.start()
        const priorDir = path.join(path.dirname(run.directory), prior)

        yield* fs.makeDirectory(priorDir, { recursive: true })
        yield* fs.writeFileString(path.join(priorDir, "report.md"), "old report\n")

        expect(yield* fs.exists(priorDir)).toBe(true)

        const finished = yield* Dream.finish(run)

        expect(yield* fs.exists(priorDir)).toBe(false)
        expect(yield* fs.exists(finished.patch)).toBe(true)
        expect(sh(vault, "branch", "--list", `dream/${prior}`)).toBe("")
        expect(sh(vault, "branch", "--list", `dream/${run.id}`)).toContain(run.id)
      })
    ))

  it.live("deletes a retired note inside the worktree via relative or absolute path, and refuses escapes, symlinks, or directories", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const { run } = yield* Dream.start()

        const outside = yield* Dream.remove(run, Dream.DeleteTarget.make(`${vault}/people/Ben Hollis.md`)).pipe(
          Effect.flip
        )

        const report = yield* Dream.remove(run, Dream.DeleteTarget.make(run.report)).pipe(Effect.flip)

        yield* fs.makeDirectory(`${run.worktree}/topics/Dir.md`, { recursive: true })
        yield* fs.symlink(`${vault}/people/Ben Hollis.md`, `${run.worktree}/people/Escape.md`)

        const dirRefused = yield* Dream.remove(run, Dream.DeleteTarget.make("topics/Dir.md")).pipe(Effect.flip)
        const symlinkRefused = yield* Dream.remove(run, Dream.DeleteTarget.make("people/Escape.md")).pipe(Effect.flip)

        expect(outside._tag).toBe("DeleteRefused")
        expect(report._tag).toBe("DeleteRefused")
        expect(dirRefused._tag).toBe("DeleteRefused")
        expect(symlinkRefused._tag).toBe("DeleteRefused")

        const removed = yield* Dream.remove(run, Dream.DeleteTarget.make("people/Ben Hollis.md"))

        expect(removed).toBe("people/Ben Hollis.md")
        expect(yield* fs.exists(`${run.worktree}/people/Ben Hollis.md`)).toBe(false)

        yield* fs.remove(`${run.worktree}/people/Escape.md`)
        yield* fs.remove(`${run.worktree}/topics`, { recursive: true })

        const finished = yield* Dream.finish(run)

        expect(finished.files).toEqual(["people/Ben Hollis.md"])
        expect(yield* fs.readFileString(finished.patch)).toContain("deleted file mode")
        sh(vault, "apply", "--check", finished.patch)
      })
    ))

  it.live("refuses a vault that isn't a git repository", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem

        yield* fs.remove(`${vault}/.git`, { recursive: true })

        const error = yield* Dream.start().pipe(Effect.flip)

        expect(error.reason._tag).toBe("NotAVault")
      })
    ))

  it.live("appends [Graph] backlinks and shared tags when the dream extension reads a note inside its active worktree", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const home = yield* Home

        yield* fs.makeDirectory(path.join(vault, "tasks"), { recursive: true })
        yield* fs.writeFileString(
          path.join(vault, "people", "Ben Hollis.md"),
          "---\ncreated: 2026-08-27 16:10\naliases: [Ben]\n---\nTags: [[taxes]]\n\n# Ben Hollis\n\nAccountant.\n"
        )
        yield* fs.writeFileString(
          path.join(vault, "tasks", "File Q4 taxes.md"),
          "---\ncreated: 2026-11-20 09:00\naliases: []\n---\nTags: [[taxes]]\nStatus: open\n\n# File Q4 taxes\n\nConfirm estimate with [[Ben]].\n"
        )

        const homeLayer = Layer.succeed(Home, home)

        const { session } = yield* Effect.acquireRelease(
          Effect.promise(async () => {
            const loader = new DefaultResourceLoader({
              cwd: home.cwd,
              agentDir: home.cwd,
              extensionFactories: [(pi) => DreamExtension.attach(pi, homeLayer)],
              noSkills: true,
              noPromptTemplates: true,
              noThemes: true,
              noContextFiles: true
            })

            await loader.reload()

            const modelRuntime = await ModelRuntime.create()

            return createAgentSession({
              cwd: home.cwd,
              modelRuntime,
              resourceLoader: loader,
              sessionManager: SessionManager.inMemory(home.cwd),
              tools: ["read", "edit", "write", "grep", "find", "ls", "dream_start", "dream_delete", "dream_finish"]
            })
          }),
          ({ session: active }) => Effect.sync(() => active.dispose())
        )

        const runner = session.extensionRunner

        if (runner === undefined) throw new Error("expected extension runner")

        const tools = new Map(runner.getAllRegisteredTools().map((tool) => [tool.definition.name, tool.definition]))
        const startTool = tools.get("dream_start")
        const finishTool = tools.get("dream_finish")

        const readResult = (filePath: string) =>
          Effect.promise(() =>
            runner.emitToolResult({
              type: "tool_result",
              toolCallId: "read-1",
              toolName: "read",
              input: { path: filePath },
              content: [{ type: "text", text: "# Ben Hollis" }],
              isError: false,
              details: undefined
            })
          )

        const beforeStart = yield* readResult(path.join(vault, "people", "Ben Hollis.md"))

        expect(beforeStart).toBeUndefined()

        const started = yield* Effect.promise(async () =>
          startTool?.execute("1", {}, undefined, undefined, runner.createToolContext("1", undefined))
        )

        const startText = started?.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("") ?? ""
        const worktree = /^Work in: (.+)$/m.exec(startText)?.[1] ?? ""

        const inside = yield* readResult(path.join(worktree, "people", "Ben Hollis.md"))
        const outside = yield* readResult(path.join(vault, "people", "Ben Hollis.md"))
        const rendered = JSON.stringify(inside)

        expect(rendered).toContain("[Graph]")
        expect(rendered).toContain("Backlinks (1): tasks/File Q4 taxes.md")
        expect(rendered).toContain("Shared [[taxes]] (2 live): tasks/File Q4 taxes.md")
        expect(outside).toBeUndefined()

        yield* Effect.promise(async () =>
          finishTool?.execute("2", {}, undefined, undefined, runner.createToolContext("2", undefined))
        )

        const afterFinish = yield* readResult(path.join(worktree, "people", "Ben Hollis.md"))

        expect(afterFinish).toBeUndefined()
      }).pipe(Effect.scoped)
    ))
})
