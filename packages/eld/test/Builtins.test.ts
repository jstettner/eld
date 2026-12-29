import { DefaultResourceLoader } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { Settings } from "eld"
import * as Builtins from "eld/Builtins"

describe("Builtins.extensions", () => {
  it("loads hidden eld-codemode by default and adds eld-tool-search and eld-mcp only when mcp is enabled", () => {
    expect(Builtins.extensions({ extensions: [], skills: [] })).toMatchObject([
      { name: "eld-codemode", hidden: true }
    ])

    expect(Builtins.extensions({ extensions: [], skills: [], mcp: Settings.Mcp.make(true) })).toMatchObject([
      { name: "eld-codemode", hidden: true },
      { name: "eld-tool-search", hidden: true },
      { name: "eld-mcp", hidden: true }
    ])
  })
})

describe("Builtins.forMode", () => {
  it.effect("ignores mcp.json in registered mode while loading the MCP extension", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()

      yield* fs.writeFileString(path.join(directory, "mcp.json"), "{ not valid json")

      const loaded = yield* Effect.promise(async () => {
        const loader = new DefaultResourceLoader({
          cwd: directory,
          agentDir: directory,
          extensionFactories: [...Builtins.forMode({ activateCodemode: true, mcp: "registered" })],
          noExtensions: true,
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true
        })

        await loader.reload()

        return loader.getExtensions()
      })

      expect(loaded.errors).toEqual([])
      expect(loaded.extensions.some((extension) => extension.commands.has("mcp"))).toBe(true)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
