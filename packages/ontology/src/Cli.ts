import { Clock, Console, Effect, FileSystem, Option, Path } from "effect"
import { Command, Flag } from "effect/cli"
import { Time } from "eld"
import { Home } from "eld/Home"
import { Directory } from "eld/Paths"
import * as Conventions from "./Conventions.ts"
import * as Graph from "./Graph.ts"
import * as Note from "./Note.ts"
import * as Upkeep from "./Upkeep.ts"
import { vaultOf } from "./Vault.ts"

const check = Command.make(
  "check",
  {
    vault: Flag.String("vault").pipe(
      Flag.optional,
      Flag.withDescription("The vault to check; ~/ontology when left out")
    )
  },
  Effect.fn(function*({ vault }) {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    const root = yield* Option.match(vault, {
      onNone: () => vaultOf.pipe(Effect.provide(Home.layer)),
      onSome: (given) => Effect.succeed(Directory.make(path.resolve(given)))
    })

    const files = yield* fs.readDirectory(root, { recursive: true })

    const notes = yield* Effect.filter(
      files.toSorted().map((file) => Conventions.VaultPath.make(file)),
      (file) => Effect.map(fs.stat(path.join(root, file)), (info) => info.type === "File")
    )

    const found = yield* Upkeep.check(root, notes)

    const bad = found.filter(({ problems }) => problems.length > 0)

    yield* Effect.forEach(
      bad,
      ({ note, problems }) =>
        Console.log([note, ...problems.map((problem) => `  - ${Conventions.describe(problem)}`)].join("\n"))
    )
    yield* Console.log(`${bad.length} of ${notes.length} files need fixing`)

    const markdown = yield* Effect.forEach(
      notes.filter((note) => note.endsWith(".md") && !note.split("/").some((part) => part.startsWith("."))),
      (note) =>
        fs.readFileString(path.join(root, note)).pipe(
          Effect.map((text): Note.Note => ({ path: Note.Path.make(note), text: Note.Text.make(text) }))
        )
    )

    const health = Graph.tagHealth(markdown, Time.EpochMillis.make(yield* Clock.currentTimeMillis))

    if (Option.isSome(health)) yield* Console.log(`\n${health.value}`)
  })
).pipe(Command.withDescription("Check every note in a vault against the note shape the ontology skill writes"))

export const ontology = Command.make("ontology").pipe(
  Command.withDescription("Tools for the ontology package"),
  Command.withSubcommands([check])
)
