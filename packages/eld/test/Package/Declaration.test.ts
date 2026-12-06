import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Option, Path } from "effect"
import * as Declaration from "eld/Package/Declaration"
import { Directory } from "eld/Paths"
import { fileURLToPath } from "node:url"

const fixture = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url))

describe("Declaration.backups", () => {
  it.effect("finds what a package declares once, however many of its paths eld.json lists", () =>
    Effect.gen(function*() {
      const owned = yield* Declaration.backups(
        [fixture("backup-package/skills/notes"), fixture("backup-package/skills/notes/SKILL.md")],
        Directory.make("/Users/someone")
      )

      expect(owned).toEqual([{ package: "notes", name: "notes", path: "/Users/someone/notes" }])
    }).pipe(Effect.provide(NodeServices.layer)))

  it.effect("finds nothing in a package that declares nothing", () =>
    Effect.gen(function*() {
      expect(yield* Declaration.backups([fixture("SecretExtension.ts")], Directory.make("/Users/someone"))).toEqual([])
    }).pipe(Effect.provide(NodeServices.layer)))
})

describe("Declaration.owner", () => {
  it.effect("finds the enclosing package name and directory for a file or nested directory", () =>
    Effect.gen(function*() {
      const fromDir = yield* Declaration.owner(fixture("signals-package/skills/tasks"))
      const fromFile = yield* Declaration.owner(fixture("signals-package/signals/due.md"))
      const expected = { name: "@example/tasks", directory: fixture("signals-package") }

      expect(Option.getOrUndefined(fromDir)).toEqual(expected)
      expect(Option.getOrUndefined(fromFile)).toEqual(expected)
    }).pipe(Effect.provide(NodeServices.layer)))

  it.effect("returns none when no enclosing package.json has a name", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const file = path.join(directory, "standalone.ts")

      yield* fs.writeFileString(file, "")

      expect(Option.isNone(yield* Declaration.owner(file))).toBe(true)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})

describe("Declaration.guides", () => {
  it.effect("prefers eld.name over package.json name when declaring signals", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const sensor = path.join(directory, "src", "sensor.ts")
      const guide = path.join(directory, "signals", "event.md")

      yield* fs.makeDirectory(path.join(directory, "src"), { recursive: true })
      yield* fs.makeDirectory(path.join(directory, "signals"), { recursive: true })
      yield* fs.writeFileString(sensor, "")
      yield* fs.writeFileString(guide, "# event")
      yield* fs.writeFileString(
        path.join(directory, "package.json"),
        JSON.stringify({
          name: "@example/eld",
          eld: {
            name: "skyhook",
            signals: { event: { guide: "signals/event.md" } }
          }
        })
      )

      const found = yield* Declaration.guides([sensor])

      expect(found).toEqual([{ kind: "skyhook/event", file: guide }])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
