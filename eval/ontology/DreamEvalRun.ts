import {
  type AgentSession,
  createAgentSession,
  type CreateAgentSessionOptions,
  DefaultResourceLoader,
  getAgentDir,
  ModelRuntime,
  SessionManager
} from "@earendil-works/pi-coding-agent"
import * as DreamExtension from "@eld/ontology/extension"
import * as Upkeep from "@eld/ontology/Upkeep"
import { Clock, DateTime, Duration, Effect, Equal, FileSystem, Layer, Option, Path, Record, Schema } from "effect"
import { Job, Settings, Thread, Time } from "eld"
import * as Environment from "eld/Environment/Environment"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import * as Skill from "eld/Skill"
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import * as DreamEval from "./DreamEval.ts"
import * as EvalRun from "./EvalRun.ts"

const fixture = fileURLToPath(new URL("../vault", import.meta.url))

const ontologySkill = fileURLToPath(new URL("../../packages/ontology/skills/ontology", import.meta.url))

const dreamSkill = fileURLToPath(new URL("../../packages/ontology/skills/ontology-dream", import.meta.url))

const ZONE = "America/New_York"

class DreamEvalFailed extends Schema.TaggedError<DreamEvalFailed>()("DreamEvalFailed", { cause: Schema.Defect() }) {
  override get message(): string {
    return `the run couldn't finish: ${String(this.cause)}`
  }
}

const failed = (cause: unknown) => new DreamEvalFailed({ cause })

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: "pipe" })

const homeAt = (root: string, path: Path.Path): Home["Service"] => {
  const eldRoot = path.join(root, ".eld")
  const under = (name: string) => path.join(eldRoot, name)

  return Home.of({
    root: Directory.make(eldRoot),
    settings: File.make(under("eld.json")),
    secrets: File.make(under("secrets.json")),
    jobs: Directory.make(under("jobs")),
    state: File.make(under("state.json")),
    signals: Directory.make(under("signals")),
    calibration: Directory.make(under("calibration")),
    sessions: Directory.make(under("sessions")),
    runs: Directory.make(under("runs")),
    socket: File.make(under("eld.sock")),
    cwd: Directory.make(root)
  })
}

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

const latestDreamFiles = Effect.fn("DreamEvalRun.latestDreamFiles")(function*(
  dreamRoot: string,
  vault: string
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  if (!(yield* fs.exists(dreamRoot).pipe(Effect.orElseSucceed(() => false)))) {
    return {
      patch: DreamEval.PatchText.make(""),
      patchApplies: DreamEval.CleanApply.make(false),
      report: DreamEval.ReportText.make("")
    }
  }

  const dirs = (yield* fs.readDirectory(dreamRoot).pipe(Effect.orElseSucceed(() => []))).toSorted()
  const latest = dirs.at(-1)

  if (latest === undefined) {
    return {
      patch: DreamEval.PatchText.make(""),
      patchApplies: DreamEval.CleanApply.make(false),
      report: DreamEval.ReportText.make("")
    }
  }

  const folder = path.join(dreamRoot, latest)
  const patchFile = path.join(folder, "changes.patch")
  const reportFile = path.join(folder, "report.md")

  const patch = yield* fs.readFileString(patchFile).pipe(Effect.orElseSucceed(() => ""))
  const report = yield* fs.readFileString(reportFile).pipe(Effect.orElseSucceed(() => ""))

  const patchApplies = patch.trim() === ""
    ? false
    : yield* Effect.try(() => {
      git(vault, "apply", "--check", patchFile)

      return true
    }).pipe(Effect.orElseSucceed(() => false))

  return {
    patch: DreamEval.PatchText.make(patch),
    patchApplies: DreamEval.CleanApply.make(patchApplies),
    report: DreamEval.ReportText.make(report)
  }
})

export const run = Effect.fn("DreamEvalRun.run")(function*(
  scenario: DreamEval.Scenario,
  model: Option.Option<Settings.ModelName>,
  thinking: Option.Option<typeof Settings.Thinking.Type>
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "ontology-dream-eval-" }).pipe(Effect.mapError(failed))
  const vault = path.join(root, "ontology")
  const home = homeAt(root, path)
  const homeLayer = Layer.succeed(Home, home)
  const calibrationFile = path.join(home.calibration, "ontology", "dream.md")

  yield* fs.copy(fixture, vault).pipe(Effect.mapError(failed))
  yield* Effect.forEach(
    Object.entries(scenario.adds),
    ([file, text]) =>
      fs.makeDirectory(path.dirname(path.join(vault, file)), { recursive: true }).pipe(
        Effect.andThen(fs.writeFileString(path.join(vault, file), text)),
        Effect.mapError(failed)
      )
  )

  yield* Effect.try({
    try: () => {
      git(vault, "init", "-q", "-b", "main")
      git(vault, "config", "user.name", "eld")
      git(vault, "config", "user.email", "eld@localhost")
      git(vault, "add", "-A")
      git(vault, "commit", "-q", "-m", "vault: start")
    },
    catch: failed
  })

  const calibrationInitial = DreamEval.Mode.match(scenario.mode, {
    Nightly: ({ calibration }) => calibration,
    Review: ({ calibration }) => calibration
  })

  yield* fs.makeDirectory(path.dirname(calibrationFile), { recursive: true }).pipe(
    Effect.andThen(fs.writeFileString(calibrationFile, calibrationInitial)),
    Effect.mapError(failed)
  )

  if (DreamEval.Mode.guards.Review(scenario.mode)) {
    const dreamFolder = path.join(home.root, "dream", "2026-11-24-080000")

    yield* fs.makeDirectory(dreamFolder, { recursive: true }).pipe(
      Effect.andThen(fs.writeFileString(path.join(dreamFolder, "changes.patch"), scenario.mode.patch)),
      Effect.andThen(fs.writeFileString(path.join(dreamFolder, "report.md"), scenario.mode.report)),
      Effect.mapError(failed)
    )
  }

  const before = yield* EvalRun.snapshot(vault).pipe(Effect.mapError(failed))
  const index = yield* Skill.index()
  const zone = Option.getOrElse(DateTime.zoneMakeNamed(ZONE), () => DateTime.zoneMakeLocal())
  const started = yield* Clock.currentTimeMillis

  const promptText = DreamEval.Mode.match(scenario.mode, {
    Nightly: ({ jobPrompt }) => `${jobPrompt} (Calibration file: ${calibrationFile})`,
    Review: ({ says }) => says
  })

  const { reply, tools } = yield* Effect.acquireUseRelease(
    Effect.tryPromise({
      try: async () => {
        const isNightly = DreamEval.Mode.guards.Nightly(scenario.mode)

        const envSection = Environment.describe(
          isNightly
            ? Environment.Run.cases.Job.make({ job: Job.Name.make("ontology-dream") })
            : Environment.Run.cases.Interactive.make({}),
          home.root,
          index,
          Option.some(Settings.PersonName.make("Jordan Vance")),
          Environment.Fresh.make(false)
        )

        const resourceLoader = new DefaultResourceLoader({
          cwd: root,
          agentDir: getAgentDir(),
          noExtensions: true,
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true,
          additionalSkillPaths: isNightly ? [ontologySkill, dreamSkill] : [Skill.directory, ontologySkill, dreamSkill],
          extensionFactories: isNightly
            ? [
              (pi) => DreamExtension.attach(pi, homeLayer),
              (pi) => {
                pi.on("context_with_system", (event) => ({
                  messages: Environment.stamp(
                    event.messages.map((message) =>
                      message.role === "user" ? { ...message, timestamp: scenario.at } : message
                    ),
                    zone
                  )
                }))
              }
            ]
            : [
              (pi) => Upkeep.watch(pi, Effect.succeed(Directory.make(vault))),
              (pi) => {
                pi.on("before_agent_start", (event) => {
                  event.systemPromptOptions.sections["eld"] = envSection
                })
                pi.on("context_with_system", (event) => ({
                  messages: Environment.stamp(
                    event.messages.map((message) =>
                      message.role === "user" ? { ...message, timestamp: scenario.at } : message
                    ),
                    zone
                  )
                }))
              }
            ]
        })

        await resourceLoader.reload()

        const modelRuntime = await ModelRuntime.create()

        const options: CreateAgentSessionOptions = {
          cwd: root,
          modelRuntime,
          resourceLoader,
          sessionManager: SessionManager.inMemory(root)
        }

        if (isNightly) {
          options.tools = ["read", "edit", "write", "grep", "find", "ls", "dream_start", "dream_delete", "dream_finish"]
        }

        if (Option.isSome(thinking)) options.thinkingLevel = thinking.value

        const { session } = await createAgentSession(options)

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
      Effect.tryPromise({ try: () => agent.prompt(promptText), catch: failed }).pipe(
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
  const dreamFiles = yield* latestDreamFiles(path.join(home.root, "dream"), vault)
  const calibrationAfter = yield* fs.readFileString(calibrationFile).pipe(Effect.orElseSucceed(() => ""))

  const outcome: DreamEval.Outcome = {
    before,
    after,
    window: {
      from: scenario.at,
      to: Time.EpochMillis.make(scenario.at + (ended - started))
    },
    tools,
    patch: dreamFiles.patch,
    patchApplies: dreamFiles.patchApplies,
    report: dreamFiles.report,
    calibrationAfter: DreamEval.CalibrationText.make(calibrationAfter),
    reply: Thread.Reply.make(reply)
  }

  return {
    verdicts: scenario.rules.map((rule) => DreamEval.judge(outcome, rule)),
    took,
    tools,
    reply,
    patch: dreamFiles.patch,
    calibrationAfter,
    created: Record.keys(after).filter((file) => !Record.has(before, file)),
    changed: Record.keys(after).filter((file) =>
      Record.has(before, file) && !Equal.equals(Record.get(before, file), Record.get(after, file))
    )
  }
}, Effect.scoped)
