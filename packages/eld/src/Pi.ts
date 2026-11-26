import {
  type AgentSession,
  createAgentSession,
  type CreateAgentSessionOptions,
  DefaultResourceLoader,
  getAgentDir,
  ModelRuntime,
  SessionManager
} from "@earendil-works/pi-coding-agent"
import { Context, Effect, Layer, Option, Path, Record, Schema } from "effect"
import { Home } from "./Home.ts"
import type * as Job from "./Job/Job.ts"
import * as Settings from "./Settings/Settings.ts"

const stages = {
  load: "load the session's extensions and skills",
  start: "start the session",
  prompt: "run the prompt",
  interactive: "run the interactive session"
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

class UnknownModel extends Schema.TaggedError<UnknownModel>()("UnknownModel", { model: Settings.ModelName }) {
  override get message(): string {
    return `pi has no model ${this.model} for this account; check eld.json and the account's login`
  }
}

class ReplyFailed extends Schema.TaggedError<ReplyFailed>()("ReplyFailed", {}) {
  override get message(): string {
    return "the model's reply ended in an error"
  }
}

export class RunError extends Schema.TaggedError<RunError>()("RunError", {
  reason: Schema.Union([PiFailed, NotLoaded, UnknownModel, ReplyFailed])
}) {
  override get message(): string {
    return this.reason.message
  }
}

export const failed = (stage: PiFailed["stage"]) => (cause: unknown) =>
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

const choices = Effect.fn("Pi.choices")(function*(session: Settings.Session) {
  const modelRuntime = yield* Effect.tryPromise({ try: () => ModelRuntime.create(), catch: failed("load") })
  const options: CreateAgentSessionOptions = { modelRuntime }

  if (session.tools !== undefined) options.tools = [...session.tools]

  return { modelRuntime, options }
})

const configure = Effect.fn("Pi.configure")(function*(
  agent: AgentSession,
  modelRuntime: ModelRuntime,
  session: Settings.Session
) {
  if (session.model !== undefined) {
    const name = session.model
    const { provider, id } = Settings.modelParts(name)

    const model = yield* Option.fromNullishOr(modelRuntime.getModel(provider, id)).pipe(
      Effect.fromOption,
      Effect.mapError(() => new RunError({ reason: new UnknownModel({ model: name }) }))
    )

    yield* Effect.tryPromise({ try: () => agent.setModel(model), catch: failed("start") })
  }

  if (session.thinking !== undefined) {
    const thinking = session.thinking

    yield* Effect.sync(() => agent.setThinkingLevel(thinking))
  }
})

export class Pi extends Context.Service<Pi, {
  readonly run: (job: Job.Job, session: Settings.Session) => Effect.Effect<void, RunError>
}>()("eld/Pi") {
  static readonly layer = Layer.effect(
    Pi,
    Effect.gen(function*() {
      const home = yield* Home
      const path = yield* Path.Path

      const open = (job: Job.Job, session: Settings.Session) =>
        Effect.tryPromise({
          try: async () => {
            const cwd = job.cwd ?? home.cwd
            const loaded = Settings.under(session, home.root)

            const resourceLoader = new DefaultResourceLoader({
              cwd,
              agentDir: getAgentDir(),
              noExtensions: true,
              noSkills: true,
              additionalExtensionPaths: [...loaded.extensions],
              additionalSkillPaths: [...loaded.skills]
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
            Effect.flatMap(choices(session), ({ modelRuntime, options }) =>
              Effect.tryPromise({
                try: async () => {
                  const sessionManager = job.session === undefined
                    ? SessionManager.create(cwd, path.join(home.runs, job.name))
                    : SessionManager.continueRecent(cwd, path.join(home.sessions, job.session))

                  const { session: agent } = await createAgentSession({
                    ...options,
                    cwd,
                    sessionManager,
                    resourceLoader
                  })

                  await agent.bindExtensions({ mode: "print" })

                  return { agent, modelRuntime }
                },
                catch: failed("start")
              }))
          )
        )

      return Pi.of({
        run: Effect.fn("Pi.run")((job: Job.Job, session: Settings.Session) =>
          Effect.acquireUseRelease(
            open(job, session),
            ({ agent, modelRuntime }) =>
              configure(agent, modelRuntime, session).pipe(Effect.andThen(prompt(job, agent))),
            ({ agent }) => Effect.sync(() => agent.dispose())
          )
        )
      })
    })
  )
}
