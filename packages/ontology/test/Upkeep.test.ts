import { DefaultResourceLoader } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Path } from "effect"
import { Home } from "eld/Home"
import { Directory } from "eld/Paths"
import * as Reminders from "../src/reminders.ts"
import * as Upkeep from "../src/Upkeep.ts"
import { sh, withVault } from "./vault.ts"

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
  it.effect("adds an ontology prompt section pointing at the vault before each turn", () =>
    Effect.gen(function*() {
      const { vault, handlers } = yield* vaultIn
      const [onStart] = handlers.get("before_agent_start") ?? []
      const first: Record<string, string> = {}
      const second: Record<string, string> = {}

      yield* Effect.promise(async () => onStart?.({ systemPromptOptions: { sections: first } }))
      yield* Effect.promise(async () => onStart?.({ systemPromptOptions: { sections: second } }))

      expect(first["ontology"]).toContain(vault)
      expect(second["ontology"]).toBe(first["ontology"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("checks whatever a shell command wrote into the vault, and stays quiet when it wrote nothing", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const { root, vault, handlers } = yield* vaultIn
      const [onCall] = handlers.get("tool_call") ?? []
      const [onResult] = handlers.get("tool_result") ?? []

      const shell = (id: string, change: Effect.Effect<void>) =>
        Effect.gen(function*() {
          const event = {
            toolCallId: id,
            toolName: "bash",
            input: { command: "a shell command" },
            content: [{ type: "text", text: "" }],
            isError: false
          }

          yield* Effect.promise(async () => onCall?.(event, { cwd: root }))
          yield* change

          return yield* Effect.promise(async () => onResult?.(event, { cwd: root }))
        })

      const heredoc = yield* shell(
        "1",
        fs.writeFileString(path.join(vault, "events", "Picnic.md"), picnic.replace("[[family]]", "[[outings]]")).pipe(
          Effect.orDie
        )
      )

      const stray = yield* shell("2", fs.writeFileString(path.join(vault, "events", "Picnic"), "").pipe(Effect.orDie))

      const reading = yield* shell("3", Effect.void)

      expect(JSON.stringify(heredoc)).toContain("tags/outings.md")
      expect(JSON.stringify(stray)).toContain("events/Picnic:")
      expect(reading).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("checks vault notes written by extension tools outside write, edit, and bash", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const { root, vault, handlers } = yield* vaultIn
      const [onCall] = handlers.get("tool_call") ?? []
      const [onResult] = handlers.get("tool_result") ?? []

      const invoke = (id: string, change: Effect.Effect<void>, isError = false) =>
        Effect.gen(function*() {
          const event = {
            toolCallId: id,
            toolName: "script_runner",
            input: { code: "tools.write(...)" },
            content: [{ type: "text", text: "" }],
            isError
          }

          yield* Effect.promise(async () => onCall?.(event, { cwd: root }))
          yield* change

          return yield* Effect.promise(async () => onResult?.(event, { cwd: root }))
        })

      const bare = yield* invoke(
        "ext-1",
        fs.writeFileString(path.join(vault, "events", "Concert.md"), "# Concert\n\nBare body.\n").pipe(Effect.orDie)
      )

      const partialOnError = yield* invoke(
        "ext-2",
        fs.writeFileString(path.join(vault, "events", "Picnic.md"), picnic.replace("[[family]]", "[[outings]]")).pipe(
          Effect.orDie
        ),
        true
      )

      const unchanged = yield* invoke("ext-3", Effect.void)

      expect(JSON.stringify(bare)).toContain("events/Concert.md:")
      expect(JSON.stringify(bare)).toContain("frontmatter")
      expect(JSON.stringify(partialOnError)).toContain("tags/outings.md")
      expect(unchanged).toBeUndefined()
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
      expect(JSON.stringify(broken)).toContain("[[family]]")
      expect(fine).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("flags broken wikilinks in a note and stays quiet once the linked note exists", () =>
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

      yield* fs.writeFileString(note, `${picnic}\nWith [[Rosa Alvarez]].\n`)

      const missing = yield* Effect.promise(async () => onResult?.(event, { cwd: root }))

      yield* fs.makeDirectory(path.join(vault, "people"), { recursive: true })
      yield* fs.writeFileString(
        path.join(vault, "people", "Rosa Alvarez.md"),
        "---\ncreated: 2026-11-23 18:01\naliases: []\n---\nTags: [[family]]\n\n# Rosa Alvarez\n"
      )

      const linked = yield* Effect.promise(async () => onResult?.(event, { cwd: root }))

      expect(JSON.stringify(missing)).toContain("[[Rosa Alvarez]]")
      expect(linked).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("appends a [Graph] footer with backlinks and selective shared tags when reading a vault note", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const { root, vault, handlers } = yield* vaultIn
      const [onResult] = handlers.get("tool_result") ?? []

      yield* fs.makeDirectory(path.join(vault, "people"), { recursive: true })
      yield* fs.writeFileString(
        path.join(vault, "people", "Rosa Alvarez.md"),
        "---\ncreated: 2026-11-23 18:01\naliases: []\n---\nTags: [[family]]\n\n# Rosa Alvarez\n"
      )
      yield* fs.writeFileString(path.join(vault, "events", "Picnic.md"), `${picnic}\nWith [[Rosa Alvarez]].\n`)

      const result = yield* Effect.promise(async () =>
        onResult?.(
          {
            toolName: "read",
            input: { path: "ontology/people/Rosa Alvarez.md" },
            content: [{ type: "text", text: "# Rosa Alvarez" }],
            isError: false
          },
          { cwd: root }
        )
      )

      const rendered = JSON.stringify(result)

      expect(rendered).toContain("[Graph]")
      expect(rendered).toContain("Backlinks (1): events/Picnic.md")
      expect(rendered).toContain("Shared [[family]] (2 live): events/Picnic.md")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("appends [Graph: path] footers when bash reads vault notes, and stays quiet on rg searches", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const { root, vault, handlers } = yield* vaultIn
      const [onCall] = handlers.get("tool_call") ?? []
      const [onResult] = handlers.get("tool_result") ?? []

      yield* fs.makeDirectory(path.join(vault, "people"), { recursive: true })
      yield* fs.writeFileString(
        path.join(vault, "people", "Rosa Alvarez.md"),
        "---\ncreated: 2026-11-23 18:01\naliases: []\n---\nTags: [[family]]\n\n# Rosa Alvarez\n"
      )
      yield* fs.writeFileString(path.join(vault, "events", "Picnic.md"), `${picnic}\nWith [[Rosa Alvarez]].\n`)

      const runBash = (id: string, command: string, text: string) =>
        Effect.gen(function*() {
          const event = {
            toolCallId: id,
            toolName: "bash",
            input: { command },
            content: [{ type: "text", text }],
            isError: false
          }

          yield* Effect.promise(async () => onCall?.(event, { cwd: root }))

          return yield* Effect.promise(async () => onResult?.(event, { cwd: root }))
        })

      const catResult = yield* runBash(
        "cat-1",
        "cd ~/ontology && cat \"people/Rosa Alvarez.md\"",
        "# Rosa Alvarez\n"
      )

      const searchResult = yield* runBash("rg-1", "rg -il \"rosa\" ~/ontology | head -10", "people/Rosa Alvarez.md\n")

      const rendered = JSON.stringify(catResult)

      expect(rendered).toContain("[Graph: people/Rosa Alvarez.md]")
      expect(rendered).toContain("Backlinks (1): events/Picnic.md")
      expect(rendered).toContain("Shared [[family]] (2 live): events/Picnic.md")
      expect(searchResult).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("reads packages.ontology.maxBashNotes from eld.json via reminders.attach", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const home = yield* Home

        yield* fs.makeDirectory(home.root, { recursive: true })
        yield* fs.makeDirectory(path.join(vault, "events"), { recursive: true })
        yield* fs.makeDirectory(path.join(vault, "people"), { recursive: true })
        yield* fs.makeDirectory(path.join(vault, "tags"), { recursive: true })
        yield* fs.writeFileString(path.join(vault, "tags", "family.md"), stub)
        yield* fs.writeFileString(
          path.join(vault, "people", "Rosa Alvarez.md"),
          "---\ncreated: 2026-11-23 18:01\naliases: []\n---\nTags: [[family]]\n\n# Rosa Alvarez\n"
        )
        yield* fs.writeFileString(path.join(vault, "events", "Picnic.md"), `${picnic}\nWith [[Rosa Alvarez]].\n`)

        const runCat = (config: { readonly maxBashNotes: number }) =>
          Effect.gen(function*() {
            yield* fs.writeFileString(home.settings, JSON.stringify({ packages: { ontology: { config } } }))

            const homeLayer = Layer.succeed(Home, home)

            const handlers = yield* Effect.promise(async () => {
              const loader = new DefaultResourceLoader({
                cwd: home.cwd,
                agentDir: home.cwd,
                extensionFactories: [(pi) => Reminders.attach(pi, homeLayer)],
                noSkills: true,
                noPromptTemplates: true,
                noThemes: true,
                noContextFiles: true
              })

              await loader.reload()

              return loader.getExtensions().extensions[0]?.handlers ?? new Map()
            })

            const [onCall] = handlers.get("tool_call") ?? []
            const [onResult] = handlers.get("tool_result") ?? []

            const event = {
              toolCallId: "cat-1",
              toolName: "bash",
              input: { command: "cd ~/ontology && cat \"events/Picnic.md\" \"people/Rosa Alvarez.md\"" },
              content: [{ type: "text", text: "# Picnic\n# Rosa Alvarez\n" }],
              isError: false
            }

            yield* Effect.promise(async () => onCall?.(event, { cwd: home.cwd }))

            return yield* Effect.promise(async () => onResult?.(event, { cwd: home.cwd }))
          })

        const capped = yield* runCat({ maxBashNotes: 1 })
        const rendered = JSON.stringify(capped)

        expect(rendered).toContain("[Graph: events/Picnic.md]")
        expect(rendered).not.toContain("[Graph: people/Rosa Alvarez.md]")
        expect(rendered).toContain("(+1 more note omitted)")

        const disabled = yield* runCat({ maxBashNotes: 0 })

        expect(disabled).toBeUndefined()
      })
    ))

  it.live("checkpoints vault edits made during a run on agent_end via reminders.attach", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const home = yield* Home
        const homeLayer = Layer.succeed(Home, home)

        const handlers = yield* Effect.promise(async () => {
          const loader = new DefaultResourceLoader({
            cwd: home.cwd,
            agentDir: home.cwd,
            extensionFactories: [(pi) => Reminders.attach(pi, homeLayer)],
            noSkills: true,
            noPromptTemplates: true,
            noThemes: true,
            noContextFiles: true
          })

          await loader.reload()

          return loader.getExtensions().extensions[0]?.handlers ?? new Map()
        })

        const [onStart] = handlers.get("agent_start") ?? []
        const [onEnd] = handlers.get("agent_end") ?? []

        yield* Effect.promise(async () => onStart?.({}, {}))

        const before = sh(vault, "rev-parse", "HEAD")

        yield* fs.writeFileString(
          path.join(vault, "people", "Ben Hollis.md"),
          "# Ben Hollis\n\nAccountant at Hollis & Grant.\n"
        )

        yield* Effect.promise(async () => onEnd?.({}, {}))

        expect(sh(vault, "status", "--porcelain")).toBe("")
        expect(sh(vault, "rev-parse", "HEAD")).not.toBe(before)
        expect(sh(vault, "show", "HEAD:people/Ben Hollis.md")).toContain("Hollis & Grant")
      })
    ))
})
