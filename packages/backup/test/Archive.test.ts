import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Option, Path } from "effect"
import { Home } from "eld/Home"
import { Directory } from "eld/Paths"
import { createServer, type Server } from "node:net"
import * as Archive from "../src/Archive.ts"
import { account, exists, git, settled } from "./account.ts"

describe("Archive", () => {
  it.effect("takes eld's data, the soul and what packages declare, without secrets, logs, transcripts or pi's login", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const home = yield* account()
      const agent = yield* settled(home)
      const staging = Directory.make(yield* fs.makeTempDirectoryScoped())

      const manifest = yield* Archive.stage(staging, agent).pipe(Effect.provideService(Home, home))
      const settings = yield* fs.readFileString(path.join(staging, "home", "eld.json"))

      expect(settings).toContain("<redacted>")
      expect(settings).not.toContain("hunter2")
      expect(yield* exists(path.join(staging, "home", "jobs", "brief.md"))).toBe(true)
      expect(yield* exists(path.join(staging, "home", "sessions"))).toBe(false)
      expect(yield* exists(path.join(staging, "home", "runs"))).toBe(false)
      expect(yield* exists(path.join(staging, "home", "eld.log"))).toBe(false)
      expect(yield* exists(path.join(staging, "pi", "APPEND_SYSTEM.md"))).toBe(true)
      expect(yield* exists(path.join(staging, "pi", "auth.json"))).toBe(false)
      expect(yield* exists(path.join(staging, "extra", "notes", "notes", "draft.md"))).toBe(true)
      expect(yield* exists(path.join(staging, "extra", "notes", "notes", ".git"))).toBe(false)
      expect(yield* exists(path.join(staging, "extra", "notes", "notes.bundle"))).toBe(true)
      expect(manifest.extras).toEqual([{ package: "notes", name: "notes", path: "notes", history: true }])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("restores into a new account, with the declared folder's history and its uncommitted work", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const before = yield* account()
      const staging = Directory.make(yield* fs.makeTempDirectoryScoped())

      yield* Archive.stage(staging, yield* settled(before)).pipe(Effect.provideService(Home, before))

      const after = yield* account()
      const agent = Directory.make(path.join(after.cwd, ".pi", "agent"))

      yield* Archive.restore(staging, agent).pipe(Effect.provideService(Home, after))

      const notes = path.join(after.cwd, "notes")

      expect(yield* fs.readFileString(path.join(after.jobs, "brief.md"))).toContain("Go.")
      expect(yield* fs.readFileString(after.settings)).toContain("<redacted>")
      expect(yield* fs.readFileString(path.join(agent, "APPEND_SYSTEM.md"))).toBe("You are eld.\n")
      expect(git(notes, "log", "--format=%s")).toBe("first note")
      expect(yield* fs.readFileString(path.join(notes, "draft.md"))).toBe("not committed yet\n")

      const again = yield* Archive.restore(staging, agent).pipe(Effect.provideService(Home, after), Effect.flip)

      expect(again.message).toContain("already has eld's data")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("leaves out secrets.json and the relay's socket, and keeps eld.json's references as written", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const home = yield* account()
      const agent = yield* settled(home)
      const staging = Directory.make(yield* fs.makeTempDirectoryScoped())

      yield* fs.writeFileString(
        home.settings,
        (yield* fs.readFileString(home.settings)).replace("\"hunter2\"", "{\"secret\":\"bluebubbles-password\"}")
      )
      yield* fs.writeFileString(
        path.join(home.root, "secrets.json"),
        JSON.stringify({ "bluebubbles-password": "hunter2" })
      )
      yield* Effect.acquireRelease(
        Effect.promise(() =>
          new Promise<Server>((resolve) => {
            const server = createServer()

            server.listen(path.join(home.root, "eld.sock"), () => resolve(server))
          })
        ),
        (server) => Effect.promise(() => new Promise<void>((resolve) => server.close(() => resolve())))
      )

      yield* Archive.stage(staging, agent).pipe(Effect.provideService(Home, home))

      const settings = yield* fs.readFileString(path.join(staging, "home", "eld.json"))

      expect(settings).toContain("bluebubbles-password")
      expect(settings).not.toContain("hunter2")
      expect(yield* exists(path.join(staging, "home", "secrets.json"))).toBe(false)
      expect(yield* exists(path.join(staging, "home", "eld.sock"))).toBe(false)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("stages pi config and user resource folders without credentials, transient files, or nested git/node_modules", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const home = yield* account()
      const agent = yield* settled(home)
      const staging = Directory.make(yield* fs.makeTempDirectoryScoped())

      yield* fs.writeFileString(path.join(agent, "SYSTEM.md"), "Base system prompt.\n")
      yield* fs.writeFileString(path.join(agent, "settings.json"), "{\"defaultProvider\":\"openai\"}\n")
      yield* fs.writeFileString(path.join(agent, "keybindings.json"), "{\"submit\":\"enter\"}\n")
      yield* fs.writeFileString(
        path.join(agent, "models.json"),
        JSON.stringify({
          providers: {
            custom: { baseUrl: "https://example.com/v1", apiKey: "sk-literal-model-key" },
            env: { apiKey: "$OPENAI_API_KEY" }
          }
        })
      )
      yield* fs.writeFileString(
        path.join(agent, "mcp.json"),
        JSON.stringify({
          mcpServers: {
            docs: {
              url: "https://mcp.example.com",
              headers: { Authorization: "Bearer mcp-literal-secret", "X-Ref": "Bearer ${DOCS_TOKEN}" },
              oauth: { clientSecret: "oauth-literal-secret" }
            }
          }
        })
      )

      yield* fs.makeDirectory(path.join(agent, "extensions", "local-ext", ".git"), { recursive: true })
      yield* fs.makeDirectory(path.join(agent, "extensions", "local-ext", "node_modules", "dep"), { recursive: true })
      yield* fs.writeFileString(path.join(agent, "extensions", "local-ext", "index.ts"), "export default () => {}\n")
      yield* fs.writeFileString(path.join(agent, "extensions", "local-ext", ".git", "HEAD"), "ref: refs/heads/main\n")
      yield* fs.writeFileString(path.join(agent, "extensions", "local-ext", "node_modules", "dep", "index.js"), "x\n")
      yield* fs.writeFileString(path.join(agent, "extensions", ".DS_Store"), "junk")

      yield* fs.makeDirectory(path.join(agent, "skills", "writing"), { recursive: true })
      yield* fs.writeFileString(path.join(agent, "skills", "writing", "SKILL.md"), "# Writing\n")
      yield* fs.makeDirectory(path.join(agent, "prompts"), { recursive: true })
      yield* fs.writeFileString(path.join(agent, "prompts", "review.md"), "Review carefully.\n")
      yield* fs.makeDirectory(path.join(agent, "themes"), { recursive: true })
      yield* fs.writeFileString(path.join(agent, "themes", "warm.json"), "{}\n")

      yield* fs.writeFileString(path.join(agent, "oauth.json"), "{\"access\":\"secret\"}\n")
      yield* fs.writeFileString(path.join(agent, "mcp-auth.json"), "{\"token\":\"secret\"}\n")
      yield* fs.writeFileString(path.join(agent, "auth.json.lock"), "123\n")
      yield* fs.writeFileString(path.join(agent, "models-store.json"), "{}\n")
      yield* fs.writeFileString(path.join(agent, "pi-debug.log"), "debug\n")
      yield* fs.writeFileString(path.join(agent, "mcp.log"), "mcp\n")
      yield* fs.writeFileString(path.join(agent, "crashes.json"), "[]\n")
      yield* fs.writeFileString(path.join(agent, "trust.json"), "{}\n")
      yield* fs.makeDirectory(path.join(agent, "bin"), { recursive: true })
      yield* fs.writeFileString(path.join(agent, "bin", "rg"), "binary")
      yield* fs.makeDirectory(path.join(agent, "npm", "node_modules"), { recursive: true })
      yield* fs.writeFileString(path.join(agent, "npm", "node_modules", "pkg.js"), "pkg")
      yield* fs.makeDirectory(path.join(agent, "git", "repo"), { recursive: true })
      yield* fs.writeFileString(path.join(agent, "git", "repo", "a.ts"), "a")
      yield* fs.makeDirectory(path.join(agent, "tmp"), { recursive: true })
      yield* fs.writeFileString(path.join(agent, "tmp", "scratch"), "tmp")
      yield* fs.makeDirectory(path.join(agent, "sessions"), { recursive: true })
      yield* fs.writeFileString(path.join(agent, "sessions", "personal.jsonl"), "{}\n")

      yield* Archive.stage(staging, agent).pipe(Effect.provideService(Home, home))

      const stagedModels = yield* fs.readFileString(path.join(staging, "pi", "models.json"))
      const stagedMcp = yield* fs.readFileString(path.join(staging, "pi", "mcp.json"))

      expect(stagedModels).not.toContain("sk-literal-model-key")
      expect(stagedModels).toContain("$OPENAI_API_KEY")
      expect(stagedMcp).not.toContain("mcp-literal-secret")
      expect(stagedMcp).not.toContain("oauth-literal-secret")
      expect(stagedMcp).toContain("Bearer ${DOCS_TOKEN}")

      expect(yield* exists(path.join(staging, "pi", "SYSTEM.md"))).toBe(true)
      expect(yield* exists(path.join(staging, "pi", "settings.json"))).toBe(true)
      expect(yield* exists(path.join(staging, "pi", "keybindings.json"))).toBe(true)
      expect(yield* exists(path.join(staging, "pi", "extensions", "local-ext", "index.ts"))).toBe(true)
      expect(yield* exists(path.join(staging, "pi", "extensions", "local-ext", ".git"))).toBe(false)
      expect(yield* exists(path.join(staging, "pi", "extensions", "local-ext", "node_modules"))).toBe(false)
      expect(yield* exists(path.join(staging, "pi", "extensions", ".DS_Store"))).toBe(false)
      expect(yield* exists(path.join(staging, "pi", "skills", "writing", "SKILL.md"))).toBe(true)
      expect(yield* exists(path.join(staging, "pi", "prompts", "review.md"))).toBe(true)
      expect(yield* exists(path.join(staging, "pi", "themes", "warm.json"))).toBe(true)

      for (
        const excluded of [
          "auth.json",
          "oauth.json",
          "mcp-auth.json",
          "auth.json.lock",
          "models-store.json",
          "pi-debug.log",
          "mcp.log",
          "crashes.json",
          "trust.json",
          "bin",
          "npm",
          "git",
          "tmp",
          "sessions"
        ]
      ) {
        expect(yield* exists(path.join(staging, "pi", excluded))).toBe(false)
      }

      const restored = yield* account()
      const restoredAgent = Directory.make(path.join(restored.cwd, ".pi", "agent"))

      yield* Archive.restore(staging, restoredAgent).pipe(Effect.provideService(Home, restored))

      expect(yield* fs.readFileString(path.join(restoredAgent, "SYSTEM.md"))).toBe("Base system prompt.\n")
      expect(yield* fs.readFileString(path.join(restoredAgent, "extensions", "local-ext", "index.ts"))).toBe(
        "export default () => {}\n"
      )
      expect(yield* fs.readFileString(path.join(restoredAgent, "skills", "writing", "SKILL.md"))).toBe("# Writing\n")
      expect(yield* fs.readFileString(path.join(restoredAgent, "prompts", "review.md"))).toBe("Review carefully.\n")
      expect(yield* fs.readFileString(path.join(restoredAgent, "themes", "warm.json"))).toBe("{}\n")
      expect(yield* fs.readFileString(path.join(restoredAgent, "mcp.json"))).toContain("Bearer ${DOCS_TOKEN}")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("fails staging rather than copying an unparseable models.json or mcp.json", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const home = yield* account()
      const agent = yield* settled(home)
      const staging = Directory.make(yield* fs.makeTempDirectoryScoped())

      yield* fs.writeFileString(path.join(agent, "mcp.json"), "{ \"secret\": \"do-not-leak\"")

      const error = yield* Archive.stage(staging, agent).pipe(Effect.provideService(Home, home), Effect.flip)

      expect(error.message).toContain("mcp.json")
      expect(error.message).not.toContain("do-not-leak")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("stages and restores extra files and directories listed in backup config include", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const before = yield* account()

      const agent = yield* settled(
        before,
        Option.some({
          to: "/remote.git",
          include: [
            ".pi/agent/web-search.json",
            ".pi/agent/web-search.json",
            ".config/my-tool",
            ".config/does-not-exist.json"
          ]
        })
      )

      const staging = Directory.make(yield* fs.makeTempDirectoryScoped())

      yield* fs.writeFileString(path.join(agent, "web-search.json"), "{\"provider\":\"brave\"}\n")
      yield* fs.makeDirectory(path.join(before.cwd, ".config", "my-tool", ".git"), { recursive: true })
      yield* fs.makeDirectory(path.join(before.cwd, ".config", "my-tool", "node_modules", "dep"), { recursive: true })
      yield* fs.writeFileString(path.join(before.cwd, ".config", "my-tool", "config.toml"), "mode = \"fast\"\n")
      yield* fs.writeFileString(path.join(before.cwd, ".config", "my-tool", ".git", "HEAD"), "ref: refs/heads/main\n")
      yield* fs.writeFileString(path.join(before.cwd, ".config", "my-tool", "node_modules", "dep", "a.js"), "x\n")
      yield* fs.writeFileString(path.join(before.cwd, ".config", "my-tool", ".DS_Store"), "junk")

      const manifest = yield* Archive.stage(staging, agent).pipe(Effect.provideService(Home, before))

      expect(manifest.included).toEqual([".pi/agent/web-search.json", ".config/my-tool"])
      expect(yield* exists(path.join(staging, "included", ".pi", "agent", "web-search.json"))).toBe(true)
      expect(yield* exists(path.join(staging, "included", ".config", "my-tool", "config.toml"))).toBe(true)
      expect(yield* exists(path.join(staging, "included", ".config", "my-tool", ".git"))).toBe(false)
      expect(yield* exists(path.join(staging, "included", ".config", "my-tool", "node_modules"))).toBe(false)
      expect(yield* exists(path.join(staging, "included", ".config", "my-tool", ".DS_Store"))).toBe(false)

      const after = yield* account()
      const restoredAgent = Directory.make(path.join(after.cwd, ".pi", "agent"))

      const restored = yield* Archive.restore(staging, restoredAgent).pipe(Effect.provideService(Home, after))

      expect(restored.included).toEqual([".pi/agent/web-search.json", ".config/my-tool"])
      expect(yield* fs.readFileString(path.join(restoredAgent, "web-search.json"))).toBe("{\"provider\":\"brave\"}\n")
      expect(yield* fs.readFileString(path.join(after.cwd, ".config", "my-tool", "config.toml"))).toBe(
        "mode = \"fast\"\n"
      )
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("refuses something that isn't a backup", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const empty = Directory.make(yield* fs.makeTempDirectoryScoped())
      const home = yield* account()

      const error = yield* Archive.restore(empty, empty).pipe(Effect.provideService(Home, home), Effect.flip)

      expect(error.message).toContain("isn't an eld backup")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
