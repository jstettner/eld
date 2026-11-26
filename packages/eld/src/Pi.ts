import {
  type AgentSession,
  createAgentSession,
  DefaultResourceLoader,
  getAgentDir,
  SessionManager
} from "@earendil-works/pi-coding-agent"
import { Context, Effect, Layer, Path, Record, Schema } from "effect"
import { Home } from "./Home.ts"
import type * as Job from "./Job/Job.ts"
import type * as Settings from "./Settings/Settings.ts"

const stages = {
  load: "load the session's extensions and skills",
  start: "start the session",
  prompt: "run the prompt"
}

class PiFailed extends Schema.TaggedError<PiFailed>()("PiFailed", {
  stage: Schema.Literals(Record.keys(stages)),
  cause: Schema.Defect()
}) {
  override get message(): string {
    return `pi couldn't ${stages[this.stage]}`
  }
}

class NotLoaded extends Schema.TaggedError<NotLoaded>()("NotLoaded", {
  paths: Schema.Array(Schema.String)
}) {
  override get message(): string {
    return `pi couldn't load ${this.paths.join(", ")}`
  }
}

class ReplyFailed extends Schema.TaggedError<ReplyFailed>()("ReplyFailed", {}) {
  override get message(): string {
    return "the model's reply ended in an error"
  }
}

export class RunError extends Schema.TaggedError<RunError>()("RunError", {
  reason: Schema.Union([PiFailed, NotLoaded, ReplyFailed])
}) {
  override get message(): string {
    return this.reason.message
  }
}

const failed = (stage: PiFailed["stage"]) => (cause: unknown) =>
  new RunError({ reason: new PiFailed({ stage, cause }) })

const endedInError = (session: AgentSession): boolean =>
  session.state.messages.findLast((message) => message.role === "assistant")?.stopReason === "error"

const prompt = (job: Job.Job, session: AgentSession) =>
  Effect.tryPromise({
    try: () => session.prompt(job.prompt),
    catch: failed("prompt")
  }).pipe(
    Effect.filterOrFail(
      () => !endedInError(session),
      () => new RunError({ reason: new ReplyFailed({}) })
    )
  )

const unloaded = (loader: DefaultResourceLoader): ReadonlyArray<string> => [
  ...loader.getExtensions().errors.map(({ path }) => path),
  ...loader.getSkills().diagnostics.flatMap(({ type, path }) => type === "error" ? [path ?? "a skill"] : [])
]

export class Pi extends Context.Service<Pi, {
  readonly run: (job: Job.Job, resources: Settings.Resources) => Effect.Effect<void, RunError>
}>()("eld/Pi") {
  static readonly layer = Layer.effect(
    Pi,
    Effect.gen(function*() {
      const home = yield* Home
      const path = yield* Path.Path

      const fromHome = (paths: ReadonlyArray<string>): Array<string> =>
        paths.map((each) => path.resolve(home.root, each))

      const open = (job: Job.Job, resources: Settings.Resources) =>
        Effect.tryPromise({
          try: async () => {
            const cwd = job.cwd ?? home.cwd

            const resourceLoader = new DefaultResourceLoader({
              cwd,
              agentDir: getAgentDir(),
              noExtensions: true,
              noSkills: true,
              additionalExtensionPaths: fromHome(resources.extensions),
              additionalSkillPaths: fromHome(resources.skills)
            })

            await resourceLoader.reload()

            return { cwd, resourceLoader }
          },
          catch: failed("load")
        }).pipe(
          Effect.filterOrFail(
            ({ resourceLoader }) => unloaded(resourceLoader).length === 0,
            ({ resourceLoader }) => new RunError({ reason: new NotLoaded({ paths: unloaded(resourceLoader) }) })
          ),
          Effect.flatMap(({ cwd, resourceLoader }) =>
            Effect.tryPromise({
              try: async () => {
                const sessionManager = job.session === undefined
                  ? SessionManager.create(cwd, path.join(home.runs, job.name))
                  : SessionManager.continueRecent(cwd, path.join(home.sessions, job.session))

                const { session } = await createAgentSession({ cwd, sessionManager, resourceLoader })

                await session.bindExtensions({ mode: "print" })

                return session
              },
              catch: failed("start")
            })
          )
        )

      return Pi.of({
        run: Effect.fn("Pi.run")((job: Job.Job, resources: Settings.Resources) =>
          Effect.acquireUseRelease(
            open(job, resources),
            (session) => prompt(job, session),
            (session) => Effect.sync(() => session.dispose())
          )
        )
      })
    })
  )
}
