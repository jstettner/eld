import { Clock, Console, Duration, Effect, FileSystem, Option, Path } from "effect"
import { Command, Flag } from "effect/cli"
import { Settings, Time } from "eld"
import * as Decision from "eld/Decision/Decision"
import { Home } from "eld/Home"
import { Directory } from "eld/Paths"
import * as DreamEval from "../eval/DreamEval.ts"
import * as DreamEvalRun from "../eval/DreamEvalRun.ts"
import * as Eval from "../eval/Eval.ts"
import * as EvalRun from "../eval/EvalRun.ts"
import * as GraphEval from "../eval/GraphEval.ts"
import * as GraphEvalRun from "../eval/GraphEvalRun.ts"
import * as RemindEval from "../eval/RemindEval.ts"
import * as RemindEvalRun from "../eval/RemindEvalRun.ts"
import * as Conventions from "./Conventions.ts"
import * as Graph from "./Graph.ts"
import * as Note from "./Note.ts"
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

const remindEvaluate = Command.make(
  "remind-eval",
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
      Flag.withDefault(4),
      Flag.withDescription("How many sessions to run at once")
    ),
    only: Flag.String("only").pipe(
      Flag.optional,
      Flag.withDescription("Run only scenarios whose name matches this regular expression")
    ),
    skill: Flag.String("skill").pipe(
      Flag.optional,
      Flag.withDescription("A skill folder to judge instead of the shipped one")
    ),
    guide: Flag.String("guide").pipe(
      Flag.optional,
      Flag.withDescription("A remind signal guide file to judge instead of the shipped one")
    )
  },
  Effect.fn(function*({ model, thinking, runs, only, skill, guide, parallel }) {
    const path = yield* Path.Path
    const folder = RemindEvalRun.skillOf(skill, (each) => path.resolve(each))
    const remindGuide = RemindEvalRun.guideOf(guide, (each) => path.resolve(each))

    const chosen = RemindEval.scenarios.filter((each) =>
      Option.match(only, { onNone: () => true, onSome: (pattern) => new RegExp(pattern, "i").test(each.name) })
    )

    yield* Console.log(
      `Judging reminders (${remindGuide}) on ${Option.getOrElse(model, () => "pi's default model")}${
        Option.match(thinking, { onNone: () => "", onSome: (level) => ` (thinking ${level})` })
      }: ${chosen.length} scenarios × ${runs}\n`
    )

    const results = yield* Effect.forEach(
      chosen.flatMap((scenario) => Array.from({ length: runs }, () => scenario)),
      (scenario) =>
        RemindEvalRun.run(scenario, folder, remindGuide, model, thinking).pipe(
          Effect.tap((result) =>
            Console.log(
              [
                `${RemindEval.passed(result.verdicts) ? "✓" : "✗"} ${scenario.name} (${
                  Duration.format(result.took)
                }, ${result.tools.length} tool calls, ${result.messages.length} texts)`,
                ...result.verdicts.flatMap((verdict) =>
                  Eval.Verdict.guards.Failed(verdict) ? [`    missed: ${verdict.why}`] : []
                ),
                ...(RemindEval.passed(result.verdicts)
                  ? []
                  : [
                    `    tools: ${result.tools.join(", ") || "none"}`,
                    `    texts: ${result.messages.map((message) => message.text).join(" | ") || "none"}`,
                    `    decisions: ${
                      result.decisions.filter(Decision.Entry.guards.Decided).map((entry) =>
                        `${entry.subject}=${entry.disposition._tag}`
                      ).join(", ") || "none"
                    }`,
                    `    changed: ${result.changed.join(", ") || "nothing"}`,
                    `    replied: ${result.reply.replace(/\s+/g, " ").slice(0, 300)}`
                  ])
              ].join("\n")
            )
          ),
          Effect.map((result) => result.verdicts),
          Effect.catch((error) =>
            Console.log(`✗ ${scenario.name} (didn't finish: ${error.message})`).pipe(
              Effect.as(
                scenario.rules.map((rule) =>
                  Eval.Verdict.cases.Failed.make({
                    why: RemindEval.Rule.match(rule, {
                      Vault: ({ check: vaultCheck }) => vaultCheck.why,
                      UsedTool: ({ why }) => why,
                      SentNothing: ({ why }) => why,
                      SentMessage: ({ why }) => why,
                      ReplyContains: ({ why }) => why,
                      ReplyLacks: ({ why }) => why,
                      Decided: ({ why }) => why,
                      NoUnknownSubjects: ({ why }) => why
                    })
                  })
                )
              )
            )
          )
        ),
      { concurrency: Math.max(1, parallel) }
    )

    const checks = results.flat()

    yield* Console.log(
      `\n${results.filter(RemindEval.passed).length}/${results.length} runs passed, ${
        checks.filter(Eval.Verdict.guards.Passed).length
      }/${checks.length} checks`
    )
  })
).pipe(Command.withDescription("Judge how well a model handles reminders alongside scheduled calendar blocks"))

const graphEvaluate = Command.make(
  "graph-eval",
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
      Flag.withDefault(4),
      Flag.withDescription("How many sessions to run at once")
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
    const folder = GraphEvalRun.skillOf(skill, (each) => path.resolve(each))

    const chosen = GraphEval.scenarios.filter((each) =>
      Option.match(only, { onNone: () => true, onSome: (pattern) => new RegExp(pattern, "i").test(each.name) })
    )

    yield* Console.log(
      `Judging graph traversal & tagging (${folder}) on ${Option.getOrElse(model, () => "pi's default model")}${
        Option.match(thinking, { onNone: () => "", onSome: (level) => ` (thinking ${level})` })
      }: ${chosen.length} scenarios × ${runs}\n`
    )

    const results = yield* Effect.forEach(
      chosen.flatMap((scenario) => Array.from({ length: runs }, () => scenario)),
      (scenario) =>
        GraphEvalRun.run(scenario, folder, model, thinking).pipe(
          Effect.tap((result) =>
            Console.log(
              [
                `${GraphEval.passed(result.verdicts) ? "✓" : "✗"} ${scenario.name} (${
                  Duration.format(result.took)
                }, ${result.tools.length} tool calls)`,
                ...result.verdicts.flatMap((verdict) =>
                  Eval.Verdict.guards.Failed(verdict) ? [`    missed: ${verdict.why}`] : []
                ),
                ...(GraphEval.passed(result.verdicts)
                  ? []
                  : [
                    `    tools: ${result.tools.join(", ") || "none"}`,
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
              Effect.as(
                scenario.rules.map((rule) =>
                  Eval.Verdict.cases.Failed.make({
                    why: GraphEval.Rule.match(rule, {
                      Vault: ({ check: vaultCheck }) => vaultCheck.why,
                      ReplyContains: ({ why }) => why,
                      ReplyLacks: ({ why }) => why
                    })
                  })
                )
              )
            )
          )
        ),
      { concurrency: Math.max(1, parallel) }
    )

    const checks = results.flat()

    yield* Console.log(
      `\n${results.filter(GraphEval.passed).length}/${results.length} runs passed, ${
        checks.filter(Eval.Verdict.guards.Passed).length
      }/${checks.length} checks`
    )
  })
).pipe(Command.withDescription("Judge how well a model traverses the vault graph and chooses traversable tags"))

const dreamEvaluate = Command.make(
  "dream-eval",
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
      Flag.withDefault(2),
      Flag.withDescription("How many sessions to run at once")
    ),
    only: Flag.String("only").pipe(
      Flag.optional,
      Flag.withDescription("Run only scenarios whose name matches this regular expression")
    )
  },
  Effect.fn(function*({ model, thinking, runs, only, parallel }) {
    const chosen = DreamEval.scenarios.filter((each) =>
      Option.match(only, { onNone: () => true, onSome: (pattern) => new RegExp(pattern, "i").test(each.name) })
    )

    yield* Console.log(
      `Judging ontology dream on ${Option.getOrElse(model, () => "pi's default model")}${
        Option.match(thinking, { onNone: () => "", onSome: (level) => ` (thinking ${level})` })
      }: ${chosen.length} scenarios × ${runs}\n`
    )

    const results = yield* Effect.forEach(
      chosen.flatMap((scenario) => Array.from({ length: runs }, () => scenario)),
      (scenario) =>
        DreamEvalRun.run(scenario, model, thinking).pipe(
          Effect.tap((result) =>
            Console.log(
              [
                `${DreamEval.passed(result.verdicts) ? "✓" : "✗"} ${scenario.name} (${
                  Duration.format(result.took)
                }, ${result.tools.length} tool calls)`,
                ...result.verdicts.flatMap((verdict) =>
                  Eval.Verdict.guards.Failed(verdict) ? [`    missed: ${verdict.why}`] : []
                ),
                ...(DreamEval.passed(result.verdicts)
                  ? []
                  : [
                    `    tools: ${result.tools.join(", ") || "none"}`,
                    `    changed: ${result.changed.join(", ") || "nothing"}`,
                    `    replied: ${result.reply.replace(/\s+/g, " ").slice(0, 300)}`
                  ])
              ].join("\n")
            )
          ),
          Effect.map((result) => result.verdicts),
          Effect.catch((error) =>
            Console.log(`✗ ${scenario.name} (didn't finish: ${error.message})`).pipe(
              Effect.as(
                scenario.rules.map((rule) =>
                  Eval.Verdict.cases.Failed.make({
                    why: DreamEval.Rule.match(rule, {
                      Vault: ({ check: vaultCheck }) => vaultCheck.why,
                      UsedTool: ({ why }) => why,
                      PatchApplies: ({ why }) => why,
                      PatchDeletes: ({ why }) => why,
                      PatchContains: ({ why }) => why,
                      PatchLacks: ({ why }) => why,
                      ReportContains: ({ why }) => why,
                      CalibrationContains: ({ why }) => why
                    })
                  })
                )
              )
            )
          )
        ),
      { concurrency: Math.max(1, parallel) }
    )

    const checks = results.flat()

    yield* Console.log(
      `\n${results.filter(DreamEval.passed).length}/${results.length} runs passed, ${
        checks.filter(Eval.Verdict.guards.Passed).length
      }/${checks.length} checks`
    )
  })
).pipe(Command.withDescription("Judge the nightly ontology dream and morning review feedback loop"))

export const ontology = Command.make("ontology").pipe(
  Command.withDescription("Tools for the ontology package"),
  Command.withSubcommands([evaluate, remindEvaluate, graphEvaluate, dreamEvaluate, check])
)
