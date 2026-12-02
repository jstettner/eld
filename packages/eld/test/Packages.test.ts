import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import * as Declaration from "eld/Package/Declaration"
import * as Resources from "eld/Resources"
import { fileURLToPath } from "node:url"

const packages = fileURLToPath(new URL("../../", import.meta.url))

const shipped = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const names = yield* fs.readDirectory(packages)

  const skills = yield* Effect.forEach(names, (name) =>
    Effect.gen(function*() {
      const root = path.join(packages, name, "skills")

      if (!(yield* fs.exists(root))) return []

      const each = yield* fs.readDirectory(root)

      return each.map((skill) => path.join(root, skill))
    }))

  return {
    names,
    byPackage: names.map((name, index) => ({ name, skills: skills[index] ?? [] })),
    skills: skills.flat(),
    packageFiles: names.map((name) => path.join(packages, name, "package.json"))
  }
})

describe("the packages in this repo", () => {
  it.effect("each ship at least one skill that pi loads without a warning and whose reference links exist", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const { byPackage, skills } = yield* shipped
      const cwd = yield* fs.makeTempDirectoryScoped()

      expect(byPackage.filter((each) => each.skills.length === 0).map((each) => each.name)).toEqual([])
      expect(yield* Resources.problems(cwd, { extensions: [], skills })).toEqual([])

      for (const dir of skills) {
        const text = yield* fs.readFileString(path.join(dir, "SKILL.md"))
        const links = Array.from(text.matchAll(/\]\((references\/[^)]+)\)/g), (match) => match[1] ?? "")

        for (const link of links) expect(yield* fs.exists(path.join(dir, link))).toBe(true)
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("ship every signal guide they declare", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const { packageFiles } = yield* shipped
      const guides = yield* Declaration.guides(packageFiles)

      const missing = yield* Effect.filter(guides, (guide) => Effect.map(fs.exists(guide.file), (exists) => !exists))

      expect(guides.length).toBeGreaterThan(0)
      expect(missing).toEqual([])
    }).pipe(Effect.provide(NodeServices.layer)))
})
