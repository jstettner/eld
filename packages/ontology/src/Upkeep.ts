import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { Effect, FileSystem, Option, Path, Schema } from "effect"
import { Extension } from "eld"
import * as FileError from "eld/FileError"
import { Directory, File } from "eld/Paths"
import { homedir } from "node:os"
import { resolve } from "node:path"
import * as Changes from "./Changes.ts"
import * as Conventions from "./Conventions.ts"
import * as Graph from "./Graph.ts"
import * as Note from "./Note.ts"

const ToolPath = Schema.String.pipe(Schema.brand("ToolPath"))

const decodePath = Schema.decodeUnknownOption(Schema.Struct({ path: ToolPath }))

const decodeCommand = Schema.decodeUnknownOption(Schema.Struct({ command: Graph.ShellCommand }))

const catalogOf = Effect.fn("Upkeep.catalogOf")(function*(vault: Directory) {
  const fs = yield* FileSystem.FileSystem

  if (!(yield* fs.exists(vault).pipe(Effect.orElseSucceed(() => false)))) return Conventions.catalog([])

  const files = yield* fs.readDirectory(vault, { recursive: true }).pipe(Effect.mapError(FileError.unreadable(vault)))

  return Conventions.catalog(files.map((file) => Conventions.VaultPath.make(file)))
})

export const check = Effect.fn("Upkeep.check")(function*(
  vault: Directory,
  notes: ReadonlyArray<Conventions.VaultPath>
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const known = yield* catalogOf(vault)

  return yield* Effect.forEach(notes, (note) => {
    const file = path.join(vault, note)

    return fs.readFileString(file).pipe(
      Effect.mapError(FileError.unreadable(file)),
      Effect.map((text): Conventions.Found => ({
        note,
        problems: Conventions.problems(note, Note.Text.make(text), known)
      }))
    )
  })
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
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const known = yield* catalogOf(vault).pipe(Effect.orElseSucceed(() => Conventions.catalog([])))

  const each = yield* Effect.forEach(notes, (note) =>
    fs.readFileString(path.join(vault, note)).pipe(
      Effect.map((text) => Conventions.problems(note, Note.Text.make(text), known)),
      Effect.orElseSucceed((): ReadonlyArray<Conventions.Problem> => []),
      Effect.map((problems): Conventions.Found => ({ note, problems }))
    ))

  return each.filter(({ problems }) => problems.length > 0)
})

const target = (input: string, cwd: string): string =>
  resolve(cwd, input.replace(/^@/, "").replace(/^~(?=\/|$)/, homedir()))

const SECTION = "ontology"

const Section = Schema.String.pipe(Schema.brand("OntologySection"))

type Section = typeof Section.Type

const guidance = (vault: Directory): Section =>
  Section.make(
    [
      `The ontology vault at ${vault} is the user's durable store for their world (people, companies, topics, events, meetings, tasks).`,
      "Check it before answering about anyone, anything, or any product or topic the user may already track. Reading a vault note with the read tool also returns its [Graph] backlinks and selective shared-tag neighbors.",
      "Whenever the user mentions a durable fact about their life — a plan, purchase, date, interest, preference, decision, person or commitment — capture it to the vault in the same turn, even when it came up in passing inside an unrelated question. Follow the ontology skill (read its SKILL.md before writing).",
      "Skip pure general questions with no personal detail, small talk, promos and cold outreach."
    ].join("\n\n")
  )

const readNotes = Effect.fn("Upkeep.readNotes")(function*(vault: Directory) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  if (!(yield* fs.exists(vault).pipe(Effect.orElseSucceed(() => false)))) return []

  const files = yield* fs.readDirectory(vault, { recursive: true }).pipe(Effect.orElseSucceed(() => []))

  const noteFiles = files.filter((file) =>
    !file.split("/").some((part) => part.startsWith(".")) && file.endsWith(".md")
  )

  const loaded = yield* Effect.forEach(noteFiles, (file) =>
    fs.readFileString(path.join(vault, file)).pipe(
      Effect.map((text): ReadonlyArray<Note.Note> => [{
        path: Note.Path.make(file),
        text: Note.Text.make(text)
      }]),
      Effect.orElseSucceed((): ReadonlyArray<Note.Note> => [])
    ))

  return loaded.flat()
})

const decodeNotePath = Schema.decodeOption(Note.Path)

export const readFooter = Effect.fn("Upkeep.readFooter")(function*(vault: Directory, file: File) {
  const relative = Option.flatMap(Conventions.within(vault, file), decodeNotePath)

  if (Option.isNone(relative)) return Option.none<Graph.Footer>()

  const notes = yield* readNotes(vault)

  return Graph.footer(notes, relative.value)
})

export const Options = Schema.Struct({
  maxBashNotes: Schema.optional(Graph.BashNoteLimit)
}).annotate({ identifier: "UpkeepOptions" })

export type Options = typeof Options.Type

const bashFooter = Effect.fn("Upkeep.bashFooter")(function*(
  vault: Directory,
  command: Graph.ShellCommand,
  output: Graph.ShellOutput,
  maxNotes: Graph.BashNoteLimit
) {
  const notes = yield* readNotes(vault)

  return Graph.bashFooter(notes, command, output, maxNotes)
})

const DIRECT = new Set(["read", "write", "edit", "grep", "find", "ls"])

const snapshotsChanges = (toolName: string): boolean => !DIRECT.has(toolName)

export const watch = (
  pi: ExtensionAPI,
  vault: Effect.Effect<Directory>,
  options: Effect.Effect<Options> = Effect.succeed({})
) => {
  const runtime = Extension.runtime(pi, NodeServices.layer)
  const before = new Map<string, Changes.Snapshot>()
  let section = Option.none<Section>()
  let resolvedOptions = Option.none<Options>()

  const resolveOptions = async (): Promise<Options> => {
    if (Option.isSome(resolvedOptions)) return resolvedOptions.value

    const loaded = await runtime.runPromise(options.pipe(Effect.orElseSucceed((): Options => ({}))))

    resolvedOptions = Option.some(loaded)

    return loaded
  }

  pi.on("before_agent_start", async (event) => {
    const resolved = Option.isSome(section)
      ? section.value
      : guidance(await runtime.runPromise(vault))

    section = Option.some(resolved)
    event.systemPromptOptions.sections[SECTION] = resolved
  })

  pi.on("tool_call", async (event) => {
    if (!snapshotsChanges(event.toolName)) return

    const root = await runtime.runPromise(vault)

    before.set(event.toolCallId, await runtime.runPromise(fingerprints(root).pipe(Effect.orElseSucceed(() => ({})))))
  })

  pi.on("tool_result", async (event, ctx) => {
    const root = await runtime.runPromise(vault)

    if (!event.isError && event.toolName === "read") {
      const parsed = decodePath(event.input)

      if (Option.isNone(parsed)) return undefined

      const footer = await runtime.runPromise(
        readFooter(root, File.make(target(parsed.value.path, ctx.cwd))).pipe(
          Effect.orElseSucceed(() => Option.none<Graph.Footer>())
        )
      )

      return Option.isNone(footer)
        ? undefined
        : { content: [...event.content, { type: "text" as const, text: `\n\n${footer.value}` }] }
    }

    const notes = await runtime.runPromise(
      Effect.gen(function*() {
        if (snapshotsChanges(event.toolName)) {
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
    const extras: Array<{ type: "text"; text: string }> = []

    if (!event.isError && event.toolName === "bash") {
      const parsed = decodeCommand(event.input)

      if (Option.isSome(parsed)) {
        const loaded = await resolveOptions()
        const maxBashNotes = loaded.maxBashNotes ?? Graph.DEFAULT_BASH_NOTE_LIMIT

        const output = Graph.ShellOutput.make(
          event.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n")
        )

        const footer = await runtime.runPromise(
          bashFooter(root, parsed.value.command, output, maxBashNotes).pipe(
            Effect.orElseSucceed(() => Option.none<Graph.Footer>())
          )
        )

        if (Option.isSome(footer)) extras.push({ type: "text" as const, text: `\n\n${footer.value}` })
      }
    }

    if (problems.length > 0) extras.push({ type: "text" as const, text: Conventions.report(problems) })

    return extras.length === 0 ? undefined : { content: [...event.content, ...extras] }
  })
}
