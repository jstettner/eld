import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"
import * as Themes from "eld/Style/Themes"

const ThemeFile = Schema.fromJsonString(Schema.Struct({ name: Schema.String, appearance: Schema.String }))

describe("Themes", () => {
  it.effect("chooses a light theme then a dark one, each shipped under its own name", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const chosen = Themes.choice.split("/")

      const files = yield* Effect.forEach(chosen, (name) =>
        fs.readFileString(path.join(Themes.directory, `${name}.json`)).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(ThemeFile))
        ))

      expect(files.map(({ appearance }) =>
        appearance
      )).toEqual(["light", "dark"])
      expect(files.map(({ name }) => name)).toEqual(chosen)
    }).pipe(Effect.provide(NodeServices.layer)))
})
