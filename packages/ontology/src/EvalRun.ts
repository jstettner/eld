import {
  type AgentSession,
  createAgentSession,
  DefaultResourceLoader,
  getAgentDir,
  ModelRuntime,
  SessionManager
} from "@earendil-works/pi-coding-agent"
import { Clock, Duration, Effect, FileSystem, Option, Path, Record, Schema } from "effect"
import { Settings, Time } from "eld"
import { fileURLToPath } from "node:url"
import * as Eval from "./Eval.ts"

const fixture = fileURLToPath(new URL("../eval/vault", import.meta.url))

const shippedSkill = fileURLToPath(new URL("../skills/ontology", import.meta.url))

class EvalFailed extends Schema.TaggedError<EvalFailed>()("EvalFailed", { cause: Schema.Defect() }) {
  override get message(): string {
    return `the run couldn't finish: ${String(this.cause)}`
  }
}

const failed = (cause: unknown) => new EvalFailed({ cause })

const snapshot = Effect.fn("EvalRun.snapshot")(function*(vault: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const files = yield* fs.readDirectory(vault, { recursive: true }).pipe(Effect.mapError(failed))
  const notes = files.filter((file) => file.endsWith(".md") && !file.split("/").some((part) => part.startsWith(".")))

  const read = yield* Effect.forEach(
    notes.toSorted(),
    (file) =>
      Effect.map(fs.readFileString(path.join(vault, file)), (text) => [file, text] as const).pipe(
        Effect.mapError(failed)
      )
  )

  return yield* Schema.decodeEffect(Eval.Snapshot)(Object.fromEntries(read)).pipe(Effect.orDie)
})

const replyOf = (agent: AgentSession): string =>
  agent.state.messages.findLast((message) => message.role === "assistant")?.content.flatMap((part) =>
    part.type === "text" ? [part.text] : []
  ).join("").trim() ?? ""

const toolCalls = (agent: AgentSession): number =>
  agent.state.messages.flatMap((message) =>
    message.role === "assistant" ? message.content.filter((part) => part.type === "toolCall") : []
  ).length

const today = new Date(2026, 10, 23, 18, 0)

const context = (vault: string, says: string) =>
  [
    "Today is Monday, November 23, 2026, 6:00 PM (America/New_York).",
    `The ontology vault is at ${vault}; use it instead of ~/ontology.`,
    "This is a text conversation with the user. They see only your final reply, not your tool calls. They texted:",
    "",
    says
  ].join("\n")

const converse = (cwd: string, skill: string, model: Settings.ModelName, text: string) =>
  Effect.acquireUseRelease(
    Effect.tryPromise({
      try: async () => {
        const resourceLoader = new DefaultResourceLoader({
          cwd,
          agentDir: getAgentDir(),
          noExtensions: true,
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true,
          additionalSkillPaths: [skill]
        })

        await resourceLoader.reload()

        const modelRuntime = await ModelRuntime.create()
        const { provider, id } = Settings.modelParts(model)
        const chosen = modelRuntime.getModel(provider, id)

        if (chosen === undefined) throw new Error(`pi has no model ${model}`)

        const { session } = await createAgentSession({
          cwd,
          modelRuntime,
          resourceLoader,
          sessionManager: SessionManager.inMemory(cwd)
        })

        await session.setModel(chosen)

        return session
      },
      catch: failed
    }),
    (agent) =>
      Effect.tryPromise({ try: () => agent.prompt(text), catch: failed }).pipe(
        Effect.timeout("10 minutes"),
        Effect.mapError(failed),
        Effect.map(() => ({ tools: toolCalls(agent), reply: replyOf(agent) }))
      ),
    (agent) => Effect.sync(() => agent.dispose())
  )

export const run = Effect.fn("EvalRun.run")(function*(
  scenario: Eval.Scenario,
  skill: string,
  model: Settings.ModelName
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "ontology-eval-" }).pipe(Effect.mapError(failed))
  const vault = path.join(root, "ontology")

  yield* fs.copy(fixture, vault).pipe(Effect.mapError(failed))
  yield* Effect.forEach(
    Object.entries(scenario.adds),
    ([file, text]) => fs.writeFileString(path.join(vault, file), text).pipe(Effect.mapError(failed))
  )

  const before = yield* snapshot(vault)
  const started = yield* Clock.currentTimeMillis
  const { tools, reply } = yield* converse(root, skill, model, context(vault, scenario.says))
  const ended = yield* Clock.currentTimeMillis
  const took = Duration.millis(ended - started)
  const after = yield* snapshot(vault)

  return {
    verdicts: scenario.checks.map((check) =>
      Eval.judge(before, after, {
        from: Time.EpochMillis.make(today.getTime()),
        to: Time.EpochMillis.make(today.getTime() + (ended - started))
      }, check)
    ),
    took,
    tools,
    reply,
    created: Record.keys(after).filter((file) => !Record.has(before, file)),
    changed: Record.keys(after).filter((file) =>
      Record.has(before, file) &&
      Option.getOrUndefined(Record.get(before, file)) !== Option.getOrUndefined(Record.get(after, file))
    )
  }
}, Effect.scoped)

export const skillOf = (given: Option.Option<string>, resolve: (each: string) => string) =>
  Option.match(given, { onNone: () => shippedSkill, onSome: resolve })
