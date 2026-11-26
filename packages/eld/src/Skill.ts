import { parseFrontmatter } from "@earendil-works/pi-coding-agent"
import { Effect, FileSystem, Path, Schema } from "effect"
import { fileURLToPath } from "node:url"
import { Directory } from "./Paths.ts"

export const directory = Directory.make(fileURLToPath(new URL("../skills/eld", import.meta.url)))

export const Index = Schema.NonEmptyString.pipe(Schema.brand("SkillIndex"))

export type Index = typeof Index.Type

export const index = Effect.fn("Skill.index")(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const text = yield* fs.readFileString(path.join(directory, "SKILL.md")).pipe(Effect.orDie)

  return Index.make(parseFrontmatter(text).body.trim())
})
