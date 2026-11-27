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
    skills: skills.flat(),
    packageFiles: names.map((name) => path.join(packages, name, "package.json"))
  }
})

describe("the packages in this repo", () => {
  it.effect("ship skills pi loads without a warning", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const { skills } = yield* shipped
      const cwd = yield* fs.makeTempDirectoryScoped()

      expect(skills.length).toBeGreaterThan(0)
      expect(yield* Resources.problems(cwd, { extensions: [], skills })).toEqual([])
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
