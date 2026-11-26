import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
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
