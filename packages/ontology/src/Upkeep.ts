import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { Effect, FileSystem, Option, Path, Schema } from "effect"
import { Extension } from "eld"
import * as FileError from "eld/FileError"
import { Directory } from "eld/Paths"
import { homedir } from "node:os"
import { resolve } from "node:path"
import * as Changes from "./Changes.ts"
import * as Conventions from "./Conventions.ts"
import * as Overview from "./Overview.ts"

const ToolPath = Schema.String.pipe(Schema.brand("ToolPath"))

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

const fingerprints = Effect.fn("Upkeep.fingerprints")(function*(vault: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  if (!(yield* fs.exists(vault).pipe(Effect.orElseSucceed(() => false)))) return {}

  const files = yield* fs.readDirectory(vault, { recursive: true }).pipe(Effect.mapError(FileError.unreadable(vault)))

  const stamped = yield* Effect.forEach(
    files.filter((file) => !file.split("/").some((part) => part.startsWith("."))),
    (file) =>
      fs.stat(path.join(vault, file)).pipe(
        Effect.map((info) =>
          info.type === "File"
            ? [
              [
                Conventions.VaultPath.make(file),
                Changes.fingerprint(
                  Option.getOrElse(Option.map(info.mtime, (at) => at.getTime()), () => 0),
                  Number(info.size)
                )
              ] as const
            ]
            : []
        ),
        Effect.orElseSucceed(() => [])
      )
  )

  const snapshot: Changes.Snapshot = Object.fromEntries(stamped.flat())

  return snapshot
})

const found = Effect.fn("Upkeep.found")(function*(vault: Directory, notes: ReadonlyArray<Conventions.VaultPath>) {
  const each = yield* Effect.forEach(notes, (note) =>
    problemsOf(vault, note).pipe(
      Effect.orElseSucceed((): ReadonlyArray<Conventions.Problem> => []),
      Effect.map((problems): Conventions.Found => ({ note, problems }))
    ))

  return each.filter(({ problems }) => problems.length > 0)
})

const target = (input: string, cwd: string): string =>
  resolve(cwd, input.replace(/^@/, "").replace(/^~(?=\/|$)/, homedir()))

export const watch = (pi: ExtensionAPI, vault: Effect.Effect<Directory>) => {
  const runtime = Extension.runtime(pi, NodeServices.layer)
  const before = new Map<string, Changes.Snapshot>()

  pi.on("tool_call", async (event) => {
    if (event.toolName !== "bash") return

    const root = await runtime.runPromise(vault)

    before.set(event.toolCallId, await runtime.runPromise(fingerprints(root).pipe(Effect.orElseSucceed(() => ({})))))
  })

  pi.on("tool_result", async (event, ctx) => {
    const root = await runtime.runPromise(vault)

    const notes = await runtime.runPromise(
      Effect.gen(function*() {
        if (event.toolName === "bash") {
          const start = before.get(event.toolCallId)

          before.delete(event.toolCallId)

          if (start === undefined) return []

          return Changes.changed(start, yield* fingerprints(root))
        }

        if (event.isError || (event.toolName !== "write" && event.toolName !== "edit")) return []

        return Option.toArray(
          Option.flatMap(decodePath(event.input), ({ path }) => Conventions.within(root, target(path, ctx.cwd)))
        )
      }).pipe(Effect.orElseSucceed((): ReadonlyArray<Conventions.VaultPath> => []))
    )

    const problems = await runtime.runPromise(found(root, notes))

    return problems.length === 0
      ? undefined
      : { content: [...event.content, { type: "text" as const, text: Conventions.report(problems) }] }
  })
}
