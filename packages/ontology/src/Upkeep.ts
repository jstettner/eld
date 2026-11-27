import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { Effect, FileSystem, Option, Path, Schema } from "effect"
import { Extension } from "eld"
import * as FileError from "eld/FileError"
import { Directory } from "eld/Paths"
import { homedir } from "node:os"
import { resolve } from "node:path"
import * as Conventions from "./Conventions.ts"
import * as Overview from "./Overview.ts"
import * as Writing from "./Writing.ts"

const ShellCommand = Schema.String.pipe(Schema.brand("ShellCommand"))

const ToolPath = Schema.String.pipe(Schema.brand("ToolPath"))

const decodeCommand = Schema.decodeUnknownOption(Schema.Struct({ command: ShellCommand }))

const decodePath = Schema.decodeUnknownOption(Schema.Struct({ path: ToolPath }))

const stubsIn = Effect.fn("Upkeep.stubsIn")(function*(vault: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const tags = path.join(vault, "tags")

  if (!(yield* fs.exists(tags).pipe(Effect.orElseSucceed(() => false)))) return new Set<Conventions.Tag>()

  const files = yield* fs.readDirectory(tags).pipe(Effect.mapError(FileError.unreadable(tags)))

  return new Set(
    files.filter((file) => file.endsWith(".md")).map((file) => Conventions.Tag.make(file.slice(0, -3).toLowerCase()))
  )
})

export const problemsOf = Effect.fn("Upkeep.problemsOf")(function*(vault: Directory, note: Conventions.VaultPath) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.join(vault, note)
  const text = yield* fs.readFileString(file).pipe(Effect.mapError(FileError.unreadable(file)))

  return Conventions.problems(note, Overview.NoteText.make(text), yield* stubsIn(vault))
})

const target = (input: string, cwd: string): string =>
  resolve(cwd, input.replace(/^@/, "").replace(/^~(?=\/|$)/, homedir()))

export const watch = (pi: ExtensionAPI, vault: Effect.Effect<Directory>) => {
  const runtime = Extension.runtime(pi, NodeServices.layer)

  pi.on("tool_call", async (event, ctx) => {
    if (event.toolName !== "bash") return undefined

    const root = await runtime.runPromise(vault)

    return Option.match(
      Option.flatMap(
        decodeCommand(event.input),
        ({ command }) =>
          Writing.throughShell(command, root, Directory.make(resolve(ctx.cwd)), Directory.make(homedir()))
      ),
      { onNone: () => undefined, onSome: (reason) => ({ block: true, reason }) }
    )
  })

  pi.on("tool_result", async (event, ctx) => {
    if (event.isError || (event.toolName !== "write" && event.toolName !== "edit")) return undefined

    const root = await runtime.runPromise(vault)
    const note = Option.flatMap(decodePath(event.input), ({ path }) => Conventions.within(root, target(path, ctx.cwd)))

    if (Option.isNone(note)) return undefined

    const problems = await runtime.runPromise(
      problemsOf(root, note.value).pipe(Effect.orElseSucceed((): ReadonlyArray<Conventions.Problem> => []))
    )

    return problems.length === 0
      ? undefined
      : { content: [...event.content, { type: "text" as const, text: Conventions.report(problems) }] }
  })
}
