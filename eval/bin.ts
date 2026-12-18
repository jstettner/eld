#!/usr/bin/env node
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, Path } from "effect"
import { Command, Flag } from "effect/cli"
import * as Decision from "eld/Decision/Decision"
import * as DreamEval from "./ontology/DreamEval.ts"
import * as DreamEvalRun from "./ontology/DreamEvalRun.ts"
import * as Eval from "./ontology/Eval.ts"
import * as EvalRun from "./ontology/EvalRun.ts"
import * as GraphEval from "./ontology/GraphEval.ts"
import * as GraphEvalRun from "./ontology/GraphEvalRun.ts"
import manifest from "./package.json" with { type: "json" }
import * as ProactiveEval from "./proactive/ProactiveEval.ts"
import * as ProactiveEvalRun from "./proactive/ProactiveEvalRun.ts"
import * as Runner from "./Runner.ts"

const skillFlag = Flag.String("skill").pipe(
  Flag.optional,
  Flag.withDescription("A skill folder to judge instead of the shipped one")
)

const ontology = Command.make(
  "ontology",
  { ...Runner.sharedFlags, skill: skillFlag },
  Effect.fn(function*({ model, thinking, runs, parallel, only, skill }) {
    const path = yield* Path.Path
    const folder = EvalRun.skillOf(skill, (each) => path.resolve(each))

    yield* Runner.execute({
      banner: folder,
      model,
      thinking,
      runs,
      parallel,
      only,
      scenarios: Eval.scenarios,
      fallback: (scenario) => scenario.checks.map(({ why }) => Eval.Verdict.cases.Failed.make({ why })),
      run: (scenario) =>
        EvalRun.run(scenario, folder, model, thinking).pipe(
          Effect.map((result) => ({
            verdicts: result.verdicts,
            took: result.took,
            headline: `${result.tools} tool calls, ${result.fixesAsked} fixes asked`,
            details: [
              `created: ${result.created.join(", ") || "nothing"}; changed: ${result.changed.join(", ") || "nothing"}`,
              `replied: ${result.reply.replace(/\s+/g, " ").slice(0, 300)}`
            ]
          }))
        )
    })
  })
).pipe(Command.withDescription("Judge how well a model keeps the vault with the ontology skill"))

const proactive = Command.make(
  "proactive",
  {
    ...Runner.sharedFlags,
    skill: skillFlag,
    guide: Flag.String("guide").pipe(
      Flag.optional,
      Flag.withDescription("A remind signal guide file to judge instead of the shipped one")
    )
  },
  Effect.fn(function*({ model, thinking, runs, parallel, only, skill, guide }) {
    const path = yield* Path.Path
    const folder = ProactiveEvalRun.skillOf(skill, (each) => path.resolve(each))
    const remindGuide = ProactiveEvalRun.guideOf(guide, (each) => path.resolve(each))

    yield* Runner.execute({
      banner: `proactive (${remindGuide})`,
      model,
      thinking,
      runs,
      parallel,
      only,
      scenarios: ProactiveEval.scenarios,
      fallback: (scenario) =>
        scenario.rules.map((rule) =>
          Eval.Verdict.cases.Failed.make({
            why: ProactiveEval.Rule.match(rule, {
              Vault: ({ check }) => check.why,
              UsedTool: ({ why }) => why,
              UnusedTool: ({ why }) => why,
              SentNothing: ({ why }) => why,
              SentCount: ({ why }) => why,
              SentMessage: ({ why }) => why,
              ReplyContains: ({ why }) => why,
              ReplyLacks: ({ why }) => why,
              RemindersContains: ({ why }) => why,
              RemindersLacks: ({ why }) => why,
              Decided: ({ why }) => why,
              HeldUntil: ({ why }) => why,
              NoUnknownSubjects: ({ why }) => why
            })
          })
        ),
      run: (scenario) =>
        ProactiveEvalRun.run(scenario, folder, remindGuide, model, thinking).pipe(
          Effect.map((result) => ({
            verdicts: result.verdicts,
            took: result.took,
            headline: `${result.tools.length} tool calls, ${result.messages.length} texts`,
            details: [
              `tools: ${result.tools.join(", ") || "none"}`,
              `texts: ${result.messages.map((message) => message.text).join(" | ") || "none"}`,
              `decisions: ${
                result.decisions.filter(Decision.Entry.guards.Decided).map((entry) =>
                  `${entry.subject}=${entry.disposition._tag}`
                ).join(", ") || "none"
              }`,
              `changed: ${result.changed.join(", ") || "nothing"}`,
              `replied: ${result.reply.replace(/\s+/g, " ").slice(0, 300)}`
            ]
          }))
        )
    })
  })
).pipe(Command.withDescription("Judge cross-package reminders, calendar integration, and proactive wakes"))

const graph = Command.make(
  "graph",
  { ...Runner.sharedFlags, skill: skillFlag },
  Effect.fn(function*({ model, thinking, runs, parallel, only, skill }) {
    const path = yield* Path.Path
    const folder = GraphEvalRun.skillOf(skill, (each) => path.resolve(each))

    yield* Runner.execute({
      banner: `graph traversal & tagging (${folder})`,
      model,
      thinking,
      runs,
      parallel,
      only,
      scenarios: GraphEval.scenarios,
      fallback: (scenario) =>
        scenario.rules.map((rule) =>
          Eval.Verdict.cases.Failed.make({
            why: GraphEval.Rule.match(rule, {
              Vault: ({ check }) => check.why,
              ReplyContains: ({ why }) => why,
              ReplyLacks: ({ why }) => why
            })
          })
        ),
      run: (scenario) =>
        GraphEvalRun.run(scenario, folder, model, thinking).pipe(
          Effect.map((result) => ({
            verdicts: result.verdicts,
            took: result.took,
            headline:
              `${result.tools.length} tool calls (${result.metrics.turns} turns, read=${result.metrics.vaultReads} graph=${result.metrics.graphHits} bash-read=${result.metrics.bashReads} bash-graph=${result.metrics.bashGraphHits} bash-rg=${result.metrics.bashSearches})`,
            details: [
              `tools: ${result.tools.join(", ") || "none"}`,
              `created: ${result.created.join(", ") || "nothing"}; changed: ${result.changed.join(", ") || "nothing"}`,
              `replied: ${result.reply.replace(/\s+/g, " ").slice(0, 300)}`
            ]
          }))
        )
    })
  })
).pipe(Command.withDescription("Judge vault graph traversal and tag quality"))

const dream = Command.make(
  "dream",
  Runner.sharedFlags,
  Effect.fn(function*({ model, thinking, runs, parallel, only }) {
    yield* Runner.execute({
      banner: "ontology dream",
      model,
      thinking,
      runs,
      parallel,
      only,
      scenarios: DreamEval.scenarios,
      fallback: (scenario) =>
        scenario.rules.map((rule) =>
          Eval.Verdict.cases.Failed.make({
            why: DreamEval.Rule.match(rule, {
              Vault: ({ check }) => check.why,
              UsedTool: ({ why }) => why,
              PatchApplies: ({ why }) => why,
              PatchDeletes: ({ why }) => why,
              PatchContains: ({ why }) => why,
              PatchLacks: ({ why }) => why,
              ReportContains: ({ why }) => why,
              CalibrationContains: ({ why }) => why
            })
          })
        ),
      run: (scenario) =>
        DreamEvalRun.run(scenario, model, thinking).pipe(
          Effect.map((result) => ({
            verdicts: result.verdicts,
            took: result.took,
            headline: `${result.tools.length} tool calls`,
            details: [
              `tools: ${result.tools.join(", ") || "none"}`,
              `changed: ${result.changed.join(", ") || "nothing"}`,
              `replied: ${result.reply.replace(/\s+/g, " ").slice(0, 300)}`
            ]
          }))
        )
    })
  })
).pipe(Command.withDescription("Judge the nightly ontology dream and morning review calibration loop"))

const root = Command.make("eval").pipe(
  Command.withDescription("Behavioral evals for eld"),
  Command.withSubcommands([ontology, proactive, graph, dream])
)

root.pipe(Command.run({ version: manifest.version }), Effect.provide(NodeServices.layer), NodeRuntime.runMain)
