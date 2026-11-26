import {
  type AgentSession,
  createAgentSession,
  DefaultResourceLoader,
  getAgentDir,
  SessionManager
} from "@earendil-works/pi-coding-agent"
import { Context, Effect, Layer, Path, Schema } from "effect"
import { Home } from "./Home.ts"
import type * as Job from "./Job/Job.ts"
import type * as Settings from "./Settings/Settings.ts"

export class RunError extends Schema.TaggedError<RunError>()("RunError", {
  reason: Schema.String,
  cause: Schema.Defect()
}) {}

const endedInError = (session: AgentSession): boolean =>
  session.state.messages.findLast((message) => message.role === "assistant")?.stopReason === "error"

const prompt = (job: Job.Job, session: AgentSession) =>
  Effect.tryPromise({
    try: () => session.prompt(job.prompt),
    catch: (cause) => new RunError({ reason: "pi failed the run", cause })
  }).pipe(
    Effect.filterOrFail(
      () => !endedInError(session),
      () => new RunError({ reason: "the model's reply ended in an error", cause: undefined })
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
          catch: (cause) => new RunError({ reason: "pi couldn't load the session's resources", cause })
        }).pipe(
          Effect.filterOrFail(
            ({ resourceLoader }) => unloaded(resourceLoader).length === 0,
            ({ resourceLoader }) =>
              new RunError({ reason: `pi couldn't load ${unloaded(resourceLoader).join(", ")}`, cause: undefined })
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
              catch: (cause) => new RunError({ reason: "pi couldn't start the session", cause })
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
