import {
  type AgentSession,
  createAgentSession,
  DefaultResourceLoader,
  getAgentDir,
  ModelRuntime,
  SessionManager
} from "@earendil-works/pi-coding-agent"
import * as Upkeep from "@eld/ontology/Upkeep"
import { Clock, Duration, Effect, Equal, FileSystem, Option, Path, Record, Schema } from "effect"
import { Settings, Thread, Time } from "eld"
import { Directory } from "eld/Paths"
import { fileURLToPath } from "node:url"
import * as EvalRun from "./EvalRun.ts"
import * as GraphEval from "./GraphEval.ts"

const fixture = fileURLToPath(new URL("../vault", import.meta.url))

const shippedSkill = fileURLToPath(new URL("../../packages/ontology/skills/ontology", import.meta.url))

class GraphEvalFailed extends Schema.TaggedError<GraphEvalFailed>()("GraphEvalFailed", { cause: Schema.Defect() }) {
  override get message(): string {
    return `the run couldn't finish: ${String(this.cause)}`
  }
}

const failed = (cause: unknown) => new GraphEvalFailed({ cause })

const replyOf = (agent: AgentSession): string =>
  agent.state.messages.findLast((message) => message.role === "assistant")?.content.flatMap((part) =>
    part.type === "text" ? [part.text] : []
  ).join("").trim() ?? ""

const toolsUsed = (agent: AgentSession): ReadonlyArray<Settings.ToolName> =>
  agent.state.messages.flatMap((message) =>
    message.role === "assistant"
      ? message.content.flatMap((part) => (part.type === "toolCall" ? [Settings.ToolName.make(part.name)] : []))
      : []
  )

const promptOf = (says: string): string =>
  [
    "Today is Monday, November 23, 2026, 6:00 PM (America/New_York).",
    "This is a text conversation with the user. They see only your final reply, not your tool calls. They texted:",
    "",
    says
  ].join("\n")

export const run = Effect.fn("GraphEvalRun.run")(function*(
  scenario: GraphEval.Scenario,
  skill: string,
  model: Option.Option<Settings.ModelName>,
  thinking: Option.Option<typeof Settings.Thinking.Type>
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "ontology-graph-eval-" }).pipe(Effect.mapError(failed))
  const vault = path.join(root, "ontology")

  yield* fs.copy(fixture, vault).pipe(Effect.mapError(failed))
  yield* Effect.forEach(
    Object.entries(scenario.adds),
    ([file, text]) =>
      fs.makeDirectory(path.dirname(path.join(vault, file)), { recursive: true }).pipe(
        Effect.andThen(fs.writeFileString(path.join(vault, file), text)),
        Effect.mapError(failed)
      )
  )

  const before = yield* EvalRun.snapshot(vault).pipe(Effect.mapError(failed))
  const started = yield* Clock.currentTimeMillis

  const { reply, tools } = yield* Effect.acquireUseRelease(
    Effect.tryPromise({
      try: async () => {
        const resourceLoader = new DefaultResourceLoader({
          cwd: root,
          agentDir: getAgentDir(),
          noExtensions: true,
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true,
          additionalSkillPaths: [skill],
          extensionFactories: [(pi) => Upkeep.watch(pi, Effect.succeed(Directory.make(vault)))]
        })

        await resourceLoader.reload()

        const modelRuntime = await ModelRuntime.create()

        const { session } = await createAgentSession({
          cwd: root,
          modelRuntime,
          resourceLoader,
          sessionManager: SessionManager.inMemory(root),
          ...Option.match(thinking, { onNone: () => ({}), onSome: (thinkingLevel) => ({ thinkingLevel }) })
        })

        if (Option.isSome(model)) {
          const { provider, id } = Settings.modelParts(model.value)
          const chosen = modelRuntime.getModel(provider, id)

          if (chosen === undefined) throw new Error(`pi has no model ${model.value}`)

          await session.setModel(chosen)
        }

        return session
      },
      catch: failed
    }),
    (agent) =>
      Effect.tryPromise({ try: () => agent.prompt(promptOf(scenario.says)), catch: failed }).pipe(
        Effect.timeout("20 minutes"),
        Effect.mapError(failed),
        Effect.map(() => ({
          tools: toolsUsed(agent),
          reply: replyOf(agent)
        }))
      ),
    (agent) => Effect.sync(() => agent.dispose())
  )

  const ended = yield* Clock.currentTimeMillis
  const took = Duration.millis(ended - started)
  const after = yield* EvalRun.snapshot(vault).pipe(Effect.mapError(failed))

  const outcome: GraphEval.Outcome = {
    before,
    after,
    window: {
      from: GraphEval.at,
      to: Time.EpochMillis.make(GraphEval.at + (ended - started))
    },
    tools,
    reply: Thread.Reply.make(reply)
  }

  return {
    verdicts: scenario.rules.map((rule) => GraphEval.judge(outcome, rule)),
    took,
    tools,
    reply,
    created: Record.keys(after).filter((file) => !Record.has(before, file)),
    changed: Record.keys(after).filter((file) =>
      Record.has(before, file) && !Equal.equals(Record.get(before, file), Record.get(after, file))
    )
  }
}, Effect.scoped)

export const skillOf = (given: Option.Option<string>, resolve: (each: string) => string) =>
  Option.match(given, { onNone: () => shippedSkill, onSome: resolve })
