import { DefaultResourceLoader, type ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer } from "effect"
import { Extension } from "eld"

const ran: Array<string> = []

const probe = (pi: ExtensionAPI) => {
  const runtime = Extension.runtime(pi, Layer.empty)

  pi.on("agent_start", async () => {
    await runtime.runPromise(Effect.sync(() => ran.push("ran")))
  })
}

const session = (directory: string) =>
  Effect.promise(async () => {
    const loader = new DefaultResourceLoader({
      cwd: directory,
      agentDir: directory,
      extensionFactories: [probe],
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true
    })

    await loader.reload()

    const handlers = loader.getExtensions().extensions[0]!.handlers

    return (event: string) =>
      Effect.promise(async () => {
        for (const handler of handlers.get(event) ?? []) await handler()
      })
  })

describe("Extension.runtime", () => {
  it.effect("keeps running in the next session after an earlier one shuts down", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()
      const first = yield* session(directory)
      const second = yield* session(directory)

      yield* first("session_shutdown")
      yield* second("agent_start")

      expect(ran).toEqual(["ran"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
