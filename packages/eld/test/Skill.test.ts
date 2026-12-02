import { DefaultResourceLoader } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem } from "effect"
import * as Skill from "eld/Skill"

describe("Skill", () => {
  it.effect("loads into pi as the eld skill, with nothing pi refuses", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()

      const loaded = yield* Effect.promise(async () => {
        const loader = new DefaultResourceLoader({
          cwd: directory,
          agentDir: directory,
          noExtensions: true,
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true,
          additionalSkillPaths: [Skill.directory]
        })

        await loader.reload()

        return loader.getSkills()
      })

      expect(loaded.skills.map((skill) => skill.name)).toEqual(["eld"])
      expect(loaded.diagnostics).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("links only to references that exist", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const text = yield* fs.readFileString(`${Skill.directory}/SKILL.md`)
      const links = Array.from(text.matchAll(/\]\((references\/[^)]+)\)/g), (match) => match[1] ?? "")

      expect(links.length).toBeGreaterThan(0)

      for (const link of links) expect(yield* fs.exists(`${Skill.directory}/${link}`)).toBe(true)

      expect(yield* fs.exists(Skill.onboarding)).toBe(true)
      expect(yield* fs.exists(Skill.packages)).toBe(true)
    }).pipe(Effect.provide(NodeServices.layer)))

  it.effect("reads the index without its frontmatter", () =>
    Effect.gen(function*() {
      const index = yield* Skill.index()

      expect(index.startsWith("---")).toBe(false)
      expect(index).toContain("references/")
    }).pipe(Effect.provide(NodeServices.layer)))
})
