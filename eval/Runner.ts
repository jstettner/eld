import { Console, Duration, Effect, Option } from "effect"
import { Flag } from "effect/cli"
import { Settings } from "eld"
import * as Eval from "./ontology/Eval.ts"

export const sharedFlags = {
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
    Flag.withDefault(4),
    Flag.withDescription("How many sessions to run at once")
  ),
  only: Flag.String("only").pipe(
    Flag.optional,
    Flag.withDescription("Run only scenarios whose name matches this regular expression")
  )
}

export interface RunSummary {
  readonly verdicts: ReadonlyArray<Eval.Verdict>
  readonly took: Duration.Duration
  readonly headline: string
  readonly details: ReadonlyArray<string>
}

export const execute = Effect.fn("Runner.execute")(
  function*<S extends { readonly name: string }, E extends { readonly message: string }, R>(options: {
    readonly banner: string
    readonly model: Option.Option<Settings.ModelName>
    readonly thinking: Option.Option<typeof Settings.Thinking.Type>
    readonly runs: number
    readonly parallel: number
    readonly only: Option.Option<string>
    readonly scenarios: ReadonlyArray<S>
    readonly fallback: (scenario: S) => ReadonlyArray<Eval.Verdict>
    readonly run: (scenario: S) => Effect.Effect<RunSummary, E, R>
  }) {
    const chosen = options.scenarios.filter((each) =>
      Option.match(options.only, { onNone: () => true, onSome: (pattern) => new RegExp(pattern, "i").test(each.name) })
    )

    yield* Console.log(
      `Judging ${options.banner} on ${Option.getOrElse(options.model, () => "pi's default model")}${
        Option.match(options.thinking, { onNone: () => "", onSome: (level) => ` (thinking ${level})` })
      }: ${chosen.length} scenarios × ${options.runs}\n`
    )

    const results = yield* Effect.forEach(
      chosen.flatMap((scenario) => Array.from({ length: options.runs }, () => scenario)),
      (scenario) =>
        options.run(scenario).pipe(
          Effect.tap((result) =>
            Console.log(
              [
                `${Eval.passed(result.verdicts) ? "✓" : "✗"} ${scenario.name} (${
                  Duration.format(result.took)
                }, ${result.headline})`,
                ...result.verdicts.flatMap((verdict) =>
                  Eval.Verdict.guards.Failed(verdict) ? [`    missed: ${verdict.why}`] : []
                ),
                ...(Eval.passed(result.verdicts) ? [] : result.details.map((line) => `    ${line}`))
              ].join("\n")
            )
          ),
          Effect.map((result) => result.verdicts),
          Effect.catch((error) =>
            Console.log(`✗ ${scenario.name} (didn't finish: ${error.message})`).pipe(
              Effect.as(options.fallback(scenario))
            )
          )
        ),
      { concurrency: Math.max(1, options.parallel) }
    )

    const checks = results.flat()

    yield* Console.log(
      `\n${results.filter(Eval.passed).length}/${results.length} runs passed, ${
        checks.filter(Eval.Verdict.guards.Passed).length
      }/${checks.length} checks`
    )
  }
)
