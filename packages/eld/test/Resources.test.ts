import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem } from "effect"
import * as Resources from "eld/Resources"
import { fileURLToPath } from "node:url"

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))

const problemsWith = (skills: ReadonlyArray<string>, extensions: ReadonlyArray<string> = []) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const cwd = yield* fs.makeTempDirectoryScoped()

    return yield* Resources.problems(cwd, { extensions, skills })
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

describe("Resources.problems", () => {
  it.effect("reports a skill pi can't read, with where", () =>
    Effect.gen(function*() {
      const found = yield* problemsWith([fixture("bad-skill/broken")])

      expect(found.map((each) => each.path)).toEqual([`${fixture("bad-skill/broken")}/SKILL.md`])
    }))

  it.effect("reports an extension that doesn't load", () =>
    Effect.gen(function*() {
      const found = yield* problemsWith([], [fixture("missing-extension.ts")])

      expect(found).toHaveLength(1)
    }))

  it.effect("finds nothing wrong with a skill that loads", () =>
    Effect.gen(function*() {
      expect(yield* problemsWith([fixture("signals-package/skills/tasks")])).toEqual([])
    }))
})
