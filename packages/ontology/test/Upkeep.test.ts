import { DefaultResourceLoader } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { Directory } from "eld/Paths"
import * as Upkeep from "../src/Upkeep.ts"

const picnic = "---\ncreated: 2026-11-23 18:01\naliases: []\n---\nTags: [[family]]\n\n# Picnic\n"

const stub = "---\ncreated: 2026-08-01 09:00\naliases: []\n---\n\n# family\n"

const vaultIn = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* fs.makeTempDirectoryScoped()
  const vault = path.join(root, "ontology")

  yield* fs.makeDirectory(path.join(vault, "events"), { recursive: true })
  yield* fs.makeDirectory(path.join(vault, "tags"), { recursive: true })
  yield* fs.writeFileString(path.join(vault, "tags", "family.md"), stub)

  const handlers = yield* Effect.promise(async () => {
    const loader = new DefaultResourceLoader({
      cwd: root,
      agentDir: root,
      extensionFactories: [(pi) => Upkeep.watch(pi, Effect.succeed(Directory.make(vault)))],
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true
    })

    await loader.reload()

    return loader.getExtensions().extensions[0]?.handlers ?? new Map()
  })

  return { root, vault, handlers }
})

describe("Upkeep.watch", () => {
  it.effect("blocks a shell command that writes into the vault, and lets one that reads it run", () =>
    Effect.gen(function*() {
      const { root, vault, handlers } = yield* vaultIn
      const [onCall] = handlers.get("tool_call") ?? []

      const write = yield* Effect.promise(async () =>
        onCall?.({ toolName: "bash", input: { command: `cat >> "${vault}/events/Picnic.md" <<'EOF'\nx\nEOF` } }, {
          cwd: root
        })
      )

      const read = yield* Effect.promise(async () =>
        onCall?.({ toolName: "bash", input: { command: `rg -l picnic "${vault}"` } }, { cwd: root })
      )

      expect(write).toMatchObject({ block: true })
      expect(read).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("tells the model what to fix after it writes a note that breaks the conventions", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const { root, vault, handlers } = yield* vaultIn
      const [onResult] = handlers.get("tool_result") ?? []
      const note = path.join(vault, "events", "Picnic.md")

      const event = {
        toolName: "write",
        input: { path: "ontology/events/Picnic.md" },
        content: [{ type: "text", text: "Wrote it." }],
        isError: false
      }

      yield* fs.writeFileString(note, picnic.replace("[[family]]", "[[outings]]"))

      const broken = yield* Effect.promise(async () => onResult?.(event, { cwd: root }))

      yield* fs.writeFileString(note, picnic)

      const fine = yield* Effect.promise(async () => onResult?.(event, { cwd: root }))

      expect(JSON.stringify(broken)).toContain("tags/outings.md")
      expect(fine).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
