import {
  type AgentSession,
  createAgentSession,
  DefaultResourceLoader,
  getAgentDir,
  ModelRuntime,
  SessionManager
} from "@earendil-works/pi-coding-agent"
import { Array, Clock, Duration, Effect, Equal, FileSystem, Option, Path, Record, Schema } from "effect"
import { Settings, Time } from "eld"
import { Directory } from "eld/Paths"
import { fileURLToPath } from "node:url"
import * as Conventions from "./Conventions.ts"
import * as Eval from "./Eval.ts"
import * as Upkeep from "./Upkeep.ts"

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

  const notes = yield* Effect.filter(
    files.filter((file) => !file.split("/").some((part) => part.startsWith("."))),
    (file) => Effect.map(fs.stat(path.join(vault, file)), (info) => info.type === "File")
  ).pipe(Effect.mapError(failed))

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

const resultsSaying = (agent: AgentSession, text: string): number =>
  agent.state.messages.filter((message) =>
    message.role === "toolResult"
    && message.content.some((part) => part.type === "text" && part.text.includes(text))
  ).length

const toolCalls = (agent: AgentSession): number =>
  agent.state.messages.flatMap((message) =>
    message.role === "assistant" ? message.content.filter((part) => part.type === "toolCall") : []
  ).length

const today = new Date(2026, 10, 23, 18, 0)

const framing = {
  user: "This is a text conversation with the user. They see only your final reply, not your tool calls. They texted:",
  mail:
    "This is an unattended run: eld woke you because new mail arrived. Nobody reads your reply. Keep the vault current with what is worth keeping. The mail:"
}

const context = (vault: string, scenario: Eval.Scenario, first: string) =>
  [
    "Today is Monday, November 23, 2026, 6:00 PM (America/New_York).",
    `The ontology vault is at ${vault}; use it instead of ~/ontology.`,
    framing[scenario.from],
    "",
    first
  ].join("\n")

const turns = (vault: string, scenario: Eval.Scenario): Array.NonEmptyReadonlyArray<string> => {
  const [first, ...rest] = Array.append(scenario.earlier, scenario.says)

  return [context(vault, scenario, first), ...rest]
}

const converse = (
  cwd: string,
  vault: string,
  skill: string,
  model: Option.Option<Settings.ModelName>,
  thinking: Option.Option<typeof Settings.Thinking.Type>,
  texts: Array.NonEmptyReadonlyArray<string>
) =>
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
          additionalSkillPaths: [skill],
          extensionFactories: [(pi) => Upkeep.watch(pi, Effect.succeed(Directory.make(vault)))]
        })

        await resourceLoader.reload()

        const modelRuntime = await ModelRuntime.create()

        const { session } = await createAgentSession({
          cwd,
          modelRuntime,
          resourceLoader,
          sessionManager: SessionManager.inMemory(cwd),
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
      Effect.forEach(texts, (text) => Effect.tryPromise({ try: () => agent.prompt(text), catch: failed }), {
        discard: true
      }).pipe(
        Effect.timeout("20 minutes"),
        Effect.mapError(failed),
        Effect.map(() => ({
          tools: toolCalls(agent),
          reply: replyOf(agent),
          fixesAsked: resultsSaying(agent, Conventions.reportOpening)
        }))
      ),
    (agent) => Effect.sync(() => agent.dispose())
  )

export const run = Effect.fn("EvalRun.run")(function*(
  scenario: Eval.Scenario,
  skill: string,
  model: Option.Option<Settings.ModelName>,
  thinking: Option.Option<typeof Settings.Thinking.Type>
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

  const { tools, reply, fixesAsked } = yield* converse(
    root,
    vault,
    skill,
    model,
    thinking,
    turns(vault, scenario)
  )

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
    fixesAsked,
    created: Record.keys(after).filter((file) => !Record.has(before, file)),
    changed: Record.keys(after).filter((file) =>
      Record.has(before, file) && !Equal.equals(Record.get(before, file), Record.get(after, file))
    )
  }
}, Effect.scoped)

export const skillOf = (given: Option.Option<string>, resolve: (each: string) => string) =>
  Option.match(given, { onNone: () => shippedSkill, onSome: resolve })
