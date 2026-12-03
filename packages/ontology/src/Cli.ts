import { Console, Duration, Effect, FileSystem, Option, Path } from "effect"
import { Command, Flag } from "effect/cli"
import { Settings } from "eld"
import { Home } from "eld/Home"
import { Directory } from "eld/Paths"
import * as Conventions from "./Conventions.ts"
import * as Eval from "./Eval.ts"
import * as EvalRun from "./EvalRun.ts"
import * as Upkeep from "./Upkeep.ts"
import { vaultOf } from "./Vault.ts"

const evaluate = Command.make(
  "eval",
  {
    model: Flag.String("model").pipe(
      Flag.withSchema(Settings.ModelName),
      Flag.optional,
      Flag.withDescription("The model to judge, as provider/id; pi's default model when left out")
    ),
    thinking: Flag.Literals("thinking", Settings.Thinking.literals).pipe(
      Flag.optional,
      Flag.withDescription("The thinking level, as eld.json names it; pi's default when left out")
    ),
    runs: Flag.Int("runs").pipe(Flag.withDefault(1), Flag.withDescription("How many times to run each scenario")),
    parallel: Flag.Int("parallel").pipe(
      Flag.withDefault(6),
      Flag.withDescription("How many sessions to run at once; leave room for the model's other users")
    ),
    only: Flag.String("only").pipe(
      Flag.optional,
      Flag.withDescription("Run only scenarios whose name matches this regular expression")
    ),
    skill: Flag.String("skill").pipe(
      Flag.optional,
      Flag.withDescription("A skill folder to judge instead of the shipped one")
    )
  },
  Effect.fn(function*({ model, thinking, runs, only, skill, parallel }) {
    const path = yield* Path.Path
    const folder = EvalRun.skillOf(skill, (each) => path.resolve(each))

    const chosen = Eval.scenarios.filter((each) =>
      Option.match(only, { onNone: () => true, onSome: (pattern) => new RegExp(pattern, "i").test(each.name) })
    )

    yield* Console.log(
      `Judging ${folder} on ${Option.getOrElse(model, () => "pi's default model")}${
        Option.match(thinking, { onNone: () => "", onSome: (level) => ` (thinking ${level})` })
      }: ${chosen.length} scenarios × ${runs}\n`
    )

    const results = yield* Effect.forEach(
      chosen.flatMap((scenario) => Array.from({ length: runs }, () => scenario)),
      (scenario) =>
        EvalRun.run(scenario, folder, model, thinking).pipe(
          Effect.tap((result) =>
            Console.log(
              [
                `${Eval.passed(result.verdicts) ? "✓" : "✗"} ${scenario.name} (${
                  Duration.format(result.took)
                }, ${result.tools} tool calls, ${result.fixesAsked} fixes asked)`,
                ...result.verdicts.flatMap((verdict) =>
                  Eval.Verdict.guards.Failed(verdict) ? [`    missed: ${verdict.why}`] : []
                ),
                ...(Eval.passed(result.verdicts)
                  ? []
                  : [
                    `    created: ${result.created.join(", ") || "nothing"}; changed: ${
                      result.changed.join(", ") || "nothing"
                    }`,
                    `    replied: ${result.reply.replace(/\s+/g, " ").slice(0, 300)}`
                  ])
              ].join("\n")
            )
          ),
          Effect.map((result) => result.verdicts),
          Effect.catch((error) =>
            Console.log(`✗ ${scenario.name} (didn't finish: ${error.message})`).pipe(
              Effect.as(scenario.checks.map(({ why }) => Eval.Verdict.cases.Failed.make({ why })))
            )
          )
        ),
      { concurrency: Math.max(1, parallel) }
    )

    const all = results
    const checks = all.flat()

    yield* Console.log(
      `\n${all.filter(Eval.passed).length}/${all.length} runs passed, ${
        checks.filter(Eval.Verdict.guards.Passed).length
      }/${checks.length} checks`
    )
  })
).pipe(Command.withDescription("Judge how well a model keeps the vault with the ontology skill, on a synthetic vault"))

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
  })
).pipe(Command.withDescription("Check every note in a vault against the note shape the ontology skill writes"))

export const ontology = Command.make("ontology").pipe(
  Command.withDescription("Tools for the ontology package"),
  Command.withSubcommands([evaluate, check])
)
