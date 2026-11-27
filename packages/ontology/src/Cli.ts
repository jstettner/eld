import { Console, Duration, Effect, Option, Path } from "effect"
import { Command, Flag } from "effect/cli"
import { Settings } from "eld"
import * as Eval from "./Eval.ts"
import * as EvalRun from "./EvalRun.ts"

const evaluate = Command.make(
  "eval",
  {
    model: Flag.String("model").pipe(
      Flag.withDefault("ollama/inkling-2-mini:latest"),
      Flag.withSchema(Settings.ModelName),
      Flag.withDescription("The model to judge, as provider/id")
    ),
    runs: Flag.Int("runs").pipe(Flag.withDefault(1), Flag.withDescription("How many times to run each scenario")),
    only: Flag.String("only").pipe(Flag.optional, Flag.withDescription("Run only scenarios whose name contains this")),
    skill: Flag.String("skill").pipe(
      Flag.optional,
      Flag.withDescription("A skill folder to judge instead of the shipped one")
    )
  },
  Effect.fn(function*({ model, runs, only, skill }) {
    const path = yield* Path.Path
    const folder = EvalRun.skillOf(skill, (each) => path.resolve(each))

    const chosen = Eval.scenarios.filter((each) =>
      Option.match(only, { onNone: () => true, onSome: (part) => each.name.includes(part) })
    )

    yield* Console.log(`Judging ${folder} on ${model}: ${chosen.length} scenarios × ${runs}\n`)

    const results = yield* Effect.forEach(
      chosen,
      (scenario) =>
        Effect.forEach(
          Array.from({ length: runs }, (_, index) => index),
          () =>
            EvalRun.run(scenario, folder, model).pipe(
              Effect.tap((result) =>
                Console.log(
                  [
                    `${Eval.passed(result.verdicts) ? "✓" : "✗"} ${scenario.name} (${
                      Duration.format(result.took)
                    }, ${result.tools} tool calls)`,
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
              )
            )
        )
    )

    const all = results.flat()
    const checks = all.flatMap((result) => result.verdicts)

    yield* Console.log(
      `\n${all.filter((result) => Eval.passed(result.verdicts)).length}/${all.length} runs passed, ${
        checks.filter(Eval.Verdict.guards.Passed).length
      }/${checks.length} checks`
    )
  })
).pipe(Command.withDescription("Judge how well a model keeps the vault with the ontology skill, on a synthetic vault"))

export const ontology = Command.make("ontology").pipe(
  Command.withDescription("Tools for the ontology package"),
  Command.withSubcommands([evaluate])
)
