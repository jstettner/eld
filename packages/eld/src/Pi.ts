import {
  type AgentSession,
  type AgentSessionEvent,
  createAgentSession,
  type CreateAgentSessionOptions,
  DefaultResourceLoader,
  getAgentDir,
  ModelRuntime,
  type PromptOptions,
  SessionManager
} from "@earendil-works/pi-coding-agent"
import { Clock, Context, DateTime, Effect, FileSystem, Layer, Option, Path, Record, Schema } from "effect"
import { extension as decisions } from "./Decision/extension.ts"
import * as Environment from "./Environment/Environment.ts"
import { extension as environment } from "./Environment/extension.ts"
import * as FileError from "./FileError.ts"
import { Home } from "./Home.ts"
import * as Job from "./Job/Job.ts"

import { Directory } from "./Paths.ts"
import * as Settings from "./Settings/Settings.ts"
import * as SettingsFile from "./Settings/SettingsFile.ts"
import * as Skill from "./Skill.ts"
import * as Command from "./Thread/Command.ts"
import * as Recent from "./Thread/Recent.ts"
import * as RecentFiles from "./Thread/RecentFiles.ts"
import * as Thread from "./Thread/Thread.ts"
import * as ThreadFiles from "./Thread/ThreadFiles.ts"
import * as Time from "./Time.ts"
import { extension as workspaceGuard } from "./Workspace/extension.ts"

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
  paths: Schema.Array(Settings.ResourcePath)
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

const statusOf = (agent: AgentSession): Command.Status => {
  const usage = Option.fromNullishOr(agent.getContextUsage())

  const context = Option.match(
    Option.flatMap(
      usage,
      ({ tokens, contextWindow }) => Option.map(Option.fromNullishOr(tokens), (known) => ({ known, contextWindow }))
    ),
    {
      onNone: () => Command.Context.cases.Unknown.make({}),
      onSome: ({ known, contextWindow }) =>
        Command.Context.cases.Known.make({
          tokens: Command.Tokens.make(known),
          window: Command.Tokens.make(contextWindow)
        })
    }
  )

  return {
    model: Option.getOrUndefined(
      Option.map(Option.fromNullishOr(agent.model), ({ provider, id }) => Settings.ModelName.make(`${provider}/${id}`))
    ),
    thinking: agent.thinkingLevel,
    context,
    messages: Command.Messages.make(
      agent.messages.filter((message) => message.role === "user" || message.role === "assistant").length
    )
  }
}

const endedInError = (session: AgentSession): boolean =>
  session.state.messages.findLast((message) => message.role === "assistant")?.stopReason === "error"

const replyOf = (session: AgentSession): Thread.Reply => {
  const last = session.state.messages.findLast((message) => message.role === "assistant")
  const content = last === undefined ? [] : last.content

  return Thread.Reply.make(content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("").trim())
}

const decodeCallId = Schema.decodeUnknownOption(Thread.CallId)

const decodeToolName = Schema.decodeUnknownOption(Settings.ToolName)

const turnEventOf = (event: AgentSessionEvent): Option.Option<Thread.TurnEvent> => {
  if (event.type === "tool_execution_start") {
    return Option.map(
      Option.all({ id: decodeCallId(event.toolCallId), tool: decodeToolName(event.toolName) }),
      ({ id, tool }) => Thread.TurnEvent.cases.ToolStarted.make({ id, tool, input: Thread.ToolInput.make(event.args) })
    )
  }

  if (event.type === "tool_execution_end") {
    return Option.map(
      Option.all({ id: decodeCallId(event.toolCallId), tool: decodeToolName(event.toolName) }),
      ({ id, tool }) => Thread.TurnEvent.cases.ToolEnded.make({ id, tool, ok: Thread.ToolOk.make(!event.isError) })
    )
  }

  return Option.none()
}

const observe = (session: AgentSession, onEvent: Option.Option<Thread.TurnObserver>) =>
  Option.match(onEvent, {
    onNone: () => Effect.void,
    onSome: (notify) =>
      Effect.acquireRelease(
        Effect.sync(() =>
          session.subscribe((event) => {
            const parsed = turnEventOf(event)

            if (Option.isSome(parsed)) notify(parsed.value)
          })
        ),
        (unsubscribe) => Effect.sync(unsubscribe)
      ).pipe(Effect.asVoid)
  })

const imageContents = (images: ReadonlyArray<Thread.Image>): NonNullable<PromptOptions["images"]> =>
  images.map(({ data, mimeType }) => ({ type: "image", data, mimeType }))

const prompt = (
  text: Job.Prompt | Thread.Text,
  images: ReadonlyArray<Thread.Image>,
  session: AgentSession
) =>
  Effect.tryPromise({
    try: () => session.prompt(text, images.length === 0 ? undefined : { images: imageContents(images) }),
    catch: failed("prompt")
  }).pipe(
    Effect.filterOrFail(
      () => !endedInError(session),
      () => new RunError({ reason: new ReplyFailed({}) })
    ),
    Effect.map(() => replyOf(session))
  )

const RecentNote = Schema.Struct({
  text: Recent.Section,
  at: Time.EpochMillis
}).annotate({ identifier: "PiRecentNote" })

type RecentNote = typeof RecentNote.Type

const Conversation = Schema.TaggedUnion({
  Fresh: { directory: Directory },
  Continued: {
    directory: Directory,
    sent: Schema.Array(Thread.Note),
    recent: Schema.optional(RecentNote)
  }
})

const recordSent = (
  sessionManager: SessionManager,
  sent: ReadonlyArray<Thread.Note>,
  recent: Option.Option<RecentNote>
): SessionManager => {
  for (const note of sent) {
    Thread.Note.match(note, {
      Sent: ({ at, text, about }) => {
        sessionManager.appendMessage({
          role: "assistant",
          content: [{
            type: "text",
            text: Thread.sentContext(text, about ?? [])
          }],
          api: "openai-completions",
          provider: "eld",
          model: "sent-from-elsewhere",
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
          },
          stopReason: "stop",
          timestamp: at
        })
      },
      Heard: ({ at, text }) => {
        sessionManager.appendMessage({
          role: "user",
          content: [{ type: "text", text }],
          timestamp: at
        })
      }
    })
  }

  if (Option.isSome(recent)) {
    sessionManager.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: recent.value.text }],
      api: "openai-completions",
      provider: "eld",
      model: "cross-session",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
      },
      stopReason: "stop",
      timestamp: recent.value.at
    })
  }

  return sessionManager
}

type Conversation = typeof Conversation.Type

const unloaded = (loader: DefaultResourceLoader): ReadonlyArray<Settings.ResourcePath> =>
  [
    ...loader.getExtensions().errors.map(({ path }) => path),
    ...loader.getSkills().diagnostics.flatMap(({ type, path }) => type === "error" ? [path ?? "a skill"] : [])
  ].map((path) => Settings.ResourcePath.make(path))

const decodeMessage = Schema.decodeUnknownOption(
  Schema.Struct({ message: Schema.String.pipe(Schema.brand("PiErrorMessage")) })
)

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

const runningKey = (name: Job.SessionName, thread: Thread.Name) => `${name}/${thread}`

export class Pi extends Context.Service<Pi, {
  readonly run: (
    job: Job.Job,
    session: Settings.Session,
    person: Settings.Person
  ) => Effect.Effect<void, RunError>
  readonly turn: (
    name: Job.SessionName,
    session: Settings.Session,
    chat: Environment.Chat,
    person: Settings.Person,
    message: Thread.Message,
    onEvent: Option.Option<Thread.TurnObserver>
  ) => Effect.Effect<Thread.Reply, RunError | FileError.FileError>
  readonly steer: (
    name: Job.SessionName,
    thread: Thread.Name,
    message: Thread.Message
  ) => Effect.Effect<Thread.Steered>
  readonly fresh: (name: Job.SessionName, thread: Thread.Name) => Effect.Effect<void, FileError.FileError>
  readonly status: (
    name: Job.SessionName,
    session: Settings.Session,
    chat: Environment.Chat,
    person: Settings.Person
  ) => Effect.Effect<Command.Status, RunError | FileError.FileError>
  readonly compact: (
    name: Job.SessionName,
    session: Settings.Session,
    chat: Environment.Chat,
    person: Settings.Person
  ) => Effect.Effect<Command.Compaction, RunError | FileError.FileError>
}>()("eld/Pi") {
  static readonly layer = Layer.effect(
    Pi,
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const home = yield* Home
      const path = yield* Path.Path
      const files = yield* Effect.context<FileSystem.FileSystem | Path.Path | Home>()
      const running = new Map<string, AgentSession>()

      const chatCwd = Effect.fn("Pi.chatCwd")(function*(chat: Environment.Chat) {
        if (chat.group === undefined) return home.cwd

        yield* fs.makeDirectory(chat.group.workspace, { recursive: true }).pipe(
          Effect.mapError(FileError.unwritable(chat.group.workspace))
        )

        return chat.group.workspace
      })

      const extensionFactoriesFor = (run: Environment.Run, person: Settings.Person, index: Skill.Index) => {
        const base = environment(run, home.root, person, index, Environment.Fresh.make(false))

        return Environment.Run.guards.Chat(run) && run.group !== undefined
          ? [base, workspaceGuard(run.group.workspace)]
          : [base, decisions(run, home)]
      }

      const open = (
        conversation: Conversation,
        cwd: Directory,
        session: Settings.Session,
        run: Environment.Run,
        person: Settings.Person
      ) =>
        Effect.flatMap(Skill.index().pipe(Effect.provide(files)), (index) =>
          Effect.tryPromise({
            try: async () => {
              const loaded = Settings.under(session, home.root)

              const isGroup = Environment.Run.guards.Chat(run) && run.group !== undefined

              const resourceLoader = new DefaultResourceLoader({
                cwd,
                agentDir: getAgentDir(),
                noExtensions: true,
                noSkills: true,
                noContextFiles: isGroup,
                additionalExtensionPaths: [...loaded.extensions],
                additionalSkillPaths: isGroup ? [...loaded.skills] : [Skill.directory, ...loaded.skills],
                extensionFactories: extensionFactoriesFor(run, person, index)
              })

              await resourceLoader.reload()

              return resourceLoader
            },
            catch: failed("load")
          }).pipe(
            Effect.filterOrFail(
              (resourceLoader) => unloaded(resourceLoader).length === 0,
              (resourceLoader) => new RunError({ reason: new NotLoaded({ paths: unloaded(resourceLoader) }) })
            ),
            Effect.flatMap((resourceLoader) =>
              Effect.flatMap(choices(session), ({ modelRuntime, options }) =>
                Effect.tryPromise({
                  try: async () => {
                    const sessionManager = Conversation.match(conversation, {
                      Fresh: ({ directory }) => SessionManager.create(cwd, directory),
                      Continued: ({ directory, sent, recent }) =>
                        recordSent(
                          SessionManager.continueRecent(cwd, directory),
                          sent,
                          Option.fromNullishOr(recent)
                        )
                    })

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
          ))

      const ask = (
        conversation: Conversation,
        cwd: Directory,
        session: Settings.Session,
        run: Environment.Run,
        person: Settings.Person,
        text: Job.Prompt | Thread.Text
      ) =>
        Effect.acquireUseRelease(
          open(conversation, cwd, session, run, person),
          ({ agent, modelRuntime }) =>
            configure(agent, modelRuntime, session).pipe(Effect.andThen(prompt(text, [], agent))),
          ({ agent }) => Effect.sync(() => agent.dispose())
        )

      const conversationOf = (job: Job.Job): Conversation =>
        Option.match(Job.continued(job), {
          onNone: () => Conversation.cases.Fresh.make({ directory: Directory.make(path.join(home.runs, job.name)) }),
          onSome: (session) =>
            Conversation.cases.Continued.make({
              directory: Directory.make(path.join(home.sessions, session)),
              sent: []
            })
        })

      return Pi.of({
        run: Effect.fn("Pi.run")(function*(job: Job.Job, session: Settings.Session, person: Settings.Person) {
          yield* ask(
            conversationOf(job),
            job.cwd ?? home.cwd,
            session,
            Environment.Run.cases.Job.make({ job: job.name }),
            person,
            job.prompt
          )
        }),
        turn: Effect.fn("Pi.turn")(function*(
          name: Job.SessionName,
          session: Settings.Session,
          chat: Environment.Chat,
          person: Settings.Person,
          message: Thread.Message,
          onEvent: Option.Option<Thread.TurnObserver>
        ) {
          const directory = yield* ThreadFiles.directory(name, chat.thread)
          const last = chat.group === undefined ? yield* ThreadFiles.activity(name, chat.thread) : Option.none()
          const sent = yield* ThreadFiles.take(name, chat.thread)
          const cwd = yield* chatCwd(chat)
          const until = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

          const recent = chat.group !== undefined
            ? Option.none<RecentNote>()
            : yield* Effect.gen(function*() {
              const settings = yield* SettingsFile.read().pipe(Effect.option)

              if (Option.isNone(settings)) return Option.none<RecentNote>()

              const floor = until - Recent.WINDOW * 60_000
              const since = Time.EpochMillis.make(Math.max(floor, Option.getOrElse(last, () => 0)))
              const exclude = [name, ...Settings.groupSessions(settings.value)]
              const turns = yield* RecentFiles.read({ since, until, exclude })

              const zone = Option.getOrElse(
                Option.flatMap(Option.fromNullishOr(person.zone), DateTime.zoneMakeNamed),
                () => DateTime.zoneMakeLocal()
              )

              return Option.map(Recent.format(turns, zone), (text): RecentNote => ({ text, at: until }))
            })

          const conversation = Conversation.cases.Continued.make({
            directory,
            sent,
            recent: Option.getOrUndefined(recent)
          })

          const key = runningKey(name, chat.thread)

          return yield* Effect.acquireUseRelease(
            open(conversation, cwd, session, chat, person),
            ({ agent, modelRuntime }) =>
              configure(agent, modelRuntime, session).pipe(
                Effect.andThen(Effect.sync(() => running.set(key, agent))),
                Effect.andThen(
                  Effect.scoped(
                    observe(agent, onEvent).pipe(Effect.andThen(prompt(message.text, message.images, agent)))
                  )
                )
              ),
            ({ agent }) =>
              Effect.sync(() => {
                if (running.get(key) === agent) running.delete(key)
                agent.dispose()
              })
          )
        }, Effect.provide(files)),
        steer: Effect.fn("Pi.steer")(function*(
          name: Job.SessionName,
          thread: Thread.Name,
          message: Thread.Message
        ) {
          const agent = Option.filter(
            Option.fromNullishOr(running.get(runningKey(name, thread))),
            (each) => each.isStreaming
          )

          if (Option.isNone(agent)) return Thread.Steered.make(false)

          const images = message.images.length === 0 ? undefined : imageContents(message.images)

          return yield* Effect.tryPromise(() => agent.value.steer(message.text, images)).pipe(
            Effect.map((disposition) => Thread.Steered.make(disposition === "queued")),
            Effect.orElseSucceed(() => Thread.Steered.make(false))
          )
        }),
        fresh: Effect.fn("Pi.fresh")(function*(name: Job.SessionName, thread: Thread.Name) {
          yield* ThreadFiles.retire(name, thread)
        }, Effect.provide(files)),
        status: Effect.fn("Pi.status")(function*(
          name: Job.SessionName,
          session: Settings.Session,
          chat: Environment.Chat,
          person: Settings.Person
        ) {
          const directory = yield* ThreadFiles.directory(name, chat.thread)
          const cwd = yield* chatCwd(chat)
          const conversation = Conversation.cases.Continued.make({ directory, sent: [] })

          return yield* Effect.acquireUseRelease(
            open(conversation, cwd, session, chat, person),
            ({ agent, modelRuntime }) =>
              configure(agent, modelRuntime, session).pipe(Effect.map(() => statusOf(agent))),
            ({ agent }) => Effect.sync(() => agent.dispose())
          )
        }, Effect.provide(files)),
        compact: Effect.fn("Pi.compact")(function*(
          name: Job.SessionName,
          session: Settings.Session,
          chat: Environment.Chat,
          person: Settings.Person
        ) {
          const directory = yield* ThreadFiles.directory(name, chat.thread)
          const cwd = yield* chatCwd(chat)
          const conversation = Conversation.cases.Continued.make({ directory, sent: [] })

          return yield* Effect.acquireUseRelease(
            open(conversation, cwd, session, chat, person),
            ({ agent, modelRuntime }) =>
              configure(agent, modelRuntime, session).pipe(
                Effect.andThen(
                  Effect.tryPromise({
                    try: () => agent.compact(),
                    catch: (cause) =>
                      Command.skipped(
                        Option.getOrElse(
                          Option.map(decodeMessage(cause), ({ message }) => message),
                          () => "pi couldn't compact it"
                        )
                      )
                  }).pipe(
                    Effect.map((result): Command.Compaction =>
                      Command.Compaction.cases.Compacted.make({
                        before: Command.Tokens.make(result.tokensBefore),
                        after: result.estimatedTokensAfter === undefined
                          ? undefined
                          : Command.Tokens.make(result.estimatedTokensAfter)
                      })
                    ),
                    Effect.catch(Effect.succeed)
                  )
                )
              ),
            ({ agent }) => Effect.sync(() => agent.dispose())
          )
        }, Effect.provide(files))
      })
    })
  )
}
