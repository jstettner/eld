import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import * as Archive from "eld/Backup/Archive"
import { Home } from "eld/Home"
import { Directory } from "eld/Paths"
import { createServer, type Server } from "node:net"
import { account, exists, git, settled } from "./account.ts"

describe("Archive", () => {
  it.effect("takes eld's data, the soul and what packages declare, without secrets, logs or pi's login", () =>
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
      expect(yield* exists(path.join(staging, "home", "sessions", "notes", "chat.jsonl"))).toBe(true)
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

  it.effect("refuses something that isn't a backup", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const empty = Directory.make(yield* fs.makeTempDirectoryScoped())
      const home = yield* account()

      const error = yield* Archive.restore(empty, empty).pipe(Effect.provideService(Home, home), Effect.flip)

      expect(error.message).toContain("isn't an eld backup")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
