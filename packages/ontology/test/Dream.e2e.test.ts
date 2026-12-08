import {
  createAgentSession,
  DefaultResourceLoader,
  getAgentDir,
  ModelRuntime,
  SessionManager
} from "@earendil-works/pi-coding-agent"
import { describe, expect, it } from "@effect/vitest"
import * as fakeLlm from "@eld/sdk/FakeLlm"
import { Effect, FileSystem, Layer, Path } from "effect"
import { Home } from "eld/Home"
import { Directory } from "eld/Paths"
import * as DreamExtension from "../src/extension.ts"
import * as Upkeep from "../src/Upkeep.ts"
import { sh, withVault } from "./vault.ts"

describe("Ontology E2E via scripted LLM", () => {
  it.live("enforces dream sandbox across real extension hooks, Guard, worktree-relative dream_delete, and symlink escapes", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const home = yield* Home
        const calFile = path.join(home.calibration, "ontology", "dream.md")
        const outsideSecret = path.join(home.cwd, "outside-secret.md")

        yield* fs.makeDirectory(path.dirname(calFile), { recursive: true })
        yield* fs.writeFileString(calFile, "# Dream calibration\n\nKeep it concise.\n")
        yield* fs.writeFileString(outsideSecret, "do not delete me\n")
        yield* fs.symlink(outsideSecret, path.join(vault, "people", "Escape.md"))
        sh(vault, "add", "-A")
        sh(vault, "commit", "-q", "-m", "vault: add symlink")

        const llm = yield* fakeLlm.start([
          fakeLlm.toolCall("read", { path: calFile }),
          fakeLlm.toolCall("dream_start", {}),
          fakeLlm.toolCall("write", { path: "~/escape-write.md", content: "nope" }),
          fakeLlm.toolCall("dream_delete", { path: "people/Escape.md" }),
          fakeLlm.toolCall("dream_delete", { path: "people/Ben Hollis.md" }),
          fakeLlm.toolCall("dream_finish", {}),
          fakeLlm.reply("dream complete")
        ])

        const homeLayer = Layer.succeed(Home, home)

        const { session } = yield* Effect.acquireRelease(
          Effect.promise(async () => {
            const loader = new DefaultResourceLoader({
              cwd: home.cwd,
              agentDir: getAgentDir(),
              noExtensions: true,
              noSkills: true,
              noPromptTemplates: true,
              noThemes: true,
              noContextFiles: true,
              extensionFactories: [(pi) => DreamExtension.attach(pi, homeLayer)]
            })

            await loader.reload()

            const modelRuntime = await ModelRuntime.create()

            const created = await createAgentSession({
              cwd: home.cwd,
              modelRuntime,
              resourceLoader: loader,
              sessionManager: SessionManager.inMemory(home.cwd),
              tools: ["read", "edit", "write", "grep", "find", "ls", "dream_start", "dream_delete", "dream_finish"]
            })

            const model = modelRuntime.getModel("fake", "scripted")

            if (model === undefined) throw new Error("missing fake/scripted model")

            await created.session.setModel(model)

            return created
          }),
          ({ session: active }) => Effect.sync(() => active.dispose())
        )

        yield* Effect.promise(() => session.prompt("Run tonight's dream."))

        const results = session.state.messages
          .filter((message) => message.role === "toolResult")
          .map((message) => ({
            tool: message.toolName,
            isError: message.isError,
            text: message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("")
          }))

        expect(results[0]).toMatchObject({ tool: "read", isError: false })
        expect(results[0]?.text).toContain("Keep it concise.")
        expect(results[1]).toMatchObject({ tool: "dream_start", isError: false })
        expect(results[2]).toMatchObject({ tool: "write", isError: true })
        expect(results[3]).toMatchObject({ tool: "dream_delete", isError: true })
        expect(results[4]).toMatchObject({ tool: "dream_delete", isError: false })
        expect(results[4]?.text).toContain("Deleted people/Ben Hollis.md.")
        expect(results[5]).toMatchObject({ tool: "dream_finish", isError: false })

        expect(yield* fs.exists(outsideSecret)).toBe(true)
        expect(yield* fs.exists(path.join(vault, "people", "Ben Hollis.md"))).toBe(true)

        const dreamDirs = yield* fs.readDirectory(path.join(home.root, "dream"))
        const patchFile = path.join(home.root, "dream", dreamDirs[0] ?? "", "changes.patch")
        const patch = yield* fs.readFileString(patchFile)

        expect(patch).toContain("diff --git a/people/Ben Hollis.md b/people/Ben Hollis.md")
        expect(patch).toContain("deleted file mode")
        sh(vault, "apply", "--check", patchFile)
        expect(llm.requests.length).toBeGreaterThanOrEqual(7)
      }).pipe(Effect.scoped)
    ))

  it.live("appends [Graph] backlinks and selective shared tags to read tool results end-to-end", () =>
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

        const llm = yield* fakeLlm.start([
          fakeLlm.toolCall("read", { path: "ontology/people/Ben Hollis.md" }),
          fakeLlm.reply("checked")
        ])

        const { session } = yield* Effect.acquireRelease(
          Effect.promise(async () => {
            const loader = new DefaultResourceLoader({
              cwd: home.cwd,
              agentDir: getAgentDir(),
              noExtensions: true,
              noSkills: true,
              noPromptTemplates: true,
              noThemes: true,
              noContextFiles: true,
              extensionFactories: [(pi) => Upkeep.watch(pi, Effect.succeed(Directory.make(vault)))]
            })

            await loader.reload()

            const modelRuntime = await ModelRuntime.create()

            const created = await createAgentSession({
              cwd: home.cwd,
              modelRuntime,
              resourceLoader: loader,
              sessionManager: SessionManager.inMemory(home.cwd)
            })

            const model = modelRuntime.getModel("fake", "scripted")

            if (model === undefined) throw new Error("missing fake/scripted model")

            await created.session.setModel(model)

            return created
          }),
          ({ session: active }) => Effect.sync(() => active.dispose())
        )

        yield* Effect.promise(() => session.prompt("Check Ben."))

        expect(llm.requests).toHaveLength(2)
        expect(llm.requests[1] ?? "").toContain("[Graph]")
        expect(llm.requests[1] ?? "").toContain("Backlinks (1): tasks/File Q4 taxes.md")
        expect(llm.requests[1] ?? "").toContain("Shared [[taxes]] (2 live): tasks/File Q4 taxes.md")
      }).pipe(Effect.scoped)
    ))
})
