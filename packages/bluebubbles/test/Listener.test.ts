import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Fiber, FileSystem, Latch, Layer, Option, Path, Ref, Schedule, Schema, type Scope } from "effect"
import { FetchHttpClient, type HttpClient } from "effect/http"
import { ChildProcessSpawner } from "effect/process"
import { type Extension, Settings, Thread } from "eld"
import * as FileError from "eld/FileError"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import { createServer, type IncomingMessage, type Server } from "node:http"
import * as Config from "../src/Config.ts"
import * as Listener from "../src/Listener.ts"
import { fakeShortcuts } from "./fakeShortcuts.ts"

interface FakeAttachment {
  readonly bytes: Buffer
  readonly contentType: string
}

interface FakeBlueBubbles {
  readonly url: string
  readonly webhooks: Map<number, string>
  readonly sent: Array<{ readonly chatGuid: string; readonly message: string }>
  readonly history: Array<Sent>
  readonly chats: Map<string, ReadonlyArray<string>>
  readonly chatLookups: Array<{ readonly guid: string; readonly include: string }>
  readonly files: Map<string, FakeAttachment>
  readonly downloaded: Array<string>
  readonly queryWith: Array<ReadonlyArray<string>>
  readonly findWith: Array<string>
  readonly registered: Promise<string>
  readonly delivered: (count: number) => Promise<void>
}

const bodyOf = (request: IncomingMessage) =>
  new Promise<string>((resolve) => {
    let body = ""
    request.on("data", (chunk: Buffer) => (body += chunk.toString()))
    request.on("end", () => resolve(body))
  })

const portOf = (server: Server): number =>
  Schema.decodeUnknownSync(Schema.Struct({ port: Schema.Int }))(server.address()).port

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const port = portOf(probe)

      probe.close(() => resolve(port))
    })
  })

type Hook = { readonly id: number; readonly url: string }

interface WireAttachment {
  readonly guid: string
  readonly mimeType?: string | null
  readonly uti?: string | null
  readonly transferName?: string | null
  readonly totalBytes?: number | null
  readonly hideAttachment?: boolean | null
  readonly isSticker?: boolean | null
}

interface Sent {
  readonly guid: string
  readonly text: string | null
  readonly isFromMe: boolean
  readonly dateCreated: number
  readonly handle: { readonly address: string }
  readonly chats: ReadonlyArray<{ readonly guid: string }>
  readonly attachments?: ReadonlyArray<WireAttachment>
  readonly threadOriginatorGuid?: string
  readonly associatedMessageType?: string
  readonly associatedMessageGuid?: string
}

type FakeChat = { readonly guid: string; readonly participants: ReadonlyArray<{ readonly address: string }> }

type FakeAnswer =
  | string
  | null
  | Hook
  | ReadonlyArray<Hook>
  | { readonly guid: string }
  | Sent
  | ReadonlyArray<Sent>
  | FakeChat

const message = (from: string, body: string, minutesAgo: number, guid: string = crypto.randomUUID()): Sent => ({
  guid,
  text: body,
  isFromMe: false,
  dateCreated: Date.now() - minutesAgo * 60_000,
  handle: { address: from },
  chats: [{ guid: `iMessage;-;${from}` }]
})

const groupMessage = (
  chatGuid: string,
  from: string,
  body: string,
  overrides: Partial<Sent> = {}
): Sent => ({
  guid: crypto.randomUUID(),
  text: body,
  isFromMe: false,
  dateCreated: Date.now(),
  handle: { address: from },
  chats: [{ guid: chatGuid }],
  ...overrides
})

const noop = () => undefined

const fakeBlueBubbles = Effect.acquireRelease(
  Effect.gen(function*() {
    let resolveRegistered: (hook: string) => void = noop
    const registered = new Promise<string>((resolve) => (resolveRegistered = resolve))
    const webhooks = new Map<number, string>()
    const sent: Array<{ chatGuid: string; message: string }> = []
    const history: Array<Sent> = []
    const chats = new Map<string, ReadonlyArray<string>>()
    const chatLookups: Array<{ guid: string; include: string }> = []
    const files = new Map<string, FakeAttachment>()
    const downloaded: Array<string> = []
    const queryWith: Array<ReadonlyArray<string>> = []
    const findWith: Array<string> = []
    let nextId = 1

    const server: Server = createServer(async (request, response) => {
      const url = new URL(request.url ?? "/", "http://localhost")

      const answer = (data: FakeAnswer) =>
        response.writeHead(200).end(JSON.stringify({ status: 200, message: "ok", data }))

      if (url.searchParams.get("password") !== "s3cret") return response.writeHead(401).end()

      if (url.pathname === "/api/v1/ping") return answer("pong")

      if (url.pathname === "/api/v1/webhook" && request.method === "GET") {
        return answer([...webhooks].map(([id, hook]) => ({ id, url: hook })))
      }

      if (url.pathname === "/api/v1/webhook" && request.method === "POST") {
        const { url: hook } = JSON.parse(await bodyOf(request))
        const id = nextId++

        webhooks.set(id, hook)
        resolveRegistered(hook)

        return answer({ id, url: hook })
      }

      if (url.pathname.startsWith("/api/v1/webhook/") && request.method === "DELETE") {
        webhooks.delete(Number(url.pathname.split("/").at(-1)))

        return answer(null)
      }

      if (url.pathname === "/api/v1/message/query" && request.method === "POST") {
        const { after, with: included } = JSON.parse(await bodyOf(request))

        queryWith.push(included ?? [])

        return answer(history.filter((each) => each.dateCreated > after))
      }

      if (url.pathname.startsWith("/api/v1/message/") && request.method === "GET") {
        const guid = decodeURIComponent(url.pathname.split("/").at(-1) ?? "")
        const known = history.find((each) => each.guid === guid)

        findWith.push(url.searchParams.get("with") ?? "")

        return known === undefined ? response.writeHead(404).end() : answer(known)
      }

      if (url.pathname.startsWith("/api/v1/chat/") && request.method === "GET") {
        const guid = decodeURIComponent(url.pathname.split("/").at(-1) ?? "")
        const participants = chats.get(guid)

        chatLookups.push({ guid, include: url.searchParams.get("with") ?? "" })

        return participants === undefined
          ? response.writeHead(404).end()
          : answer({ guid, participants: participants.map((address) => ({ address })) })
      }

      const attachmentMatch = /^\/api\/v1\/attachment\/([^/]+)\/download$/.exec(url.pathname)

      if (attachmentMatch !== null && request.method === "GET") {
        const guid = decodeURIComponent(attachmentMatch[1] ?? "")

        downloaded.push(guid)

        const file = files.get(guid)

        if (file === undefined) return response.writeHead(404).end()

        return response.writeHead(200, { "content-type": file.contentType }).end(file.bytes)
      }

      if (url.pathname === "/api/v1/message/text") {
        const { chatGuid, message: part } = JSON.parse(await bodyOf(request))

        sent.push({ chatGuid, message: part })

        return answer({ guid: "sent" })
      }

      return response.writeHead(404).end()
    })

    const port = yield* Effect.promise(() =>
      new Promise<number>((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve(portOf(server)))
      })
    )

    const delivered = async (count: number) => {
      while (sent.length < count) await new Promise((resolve) => setTimeout(resolve, 10))
    }

    return {
      server,
      fake: {
        url: `http://127.0.0.1:${port}`,
        webhooks,
        sent,
        history,
        chats,
        chatLookups,
        files,
        downloaded,
        queryWith,
        findWith,
        registered,
        delivered
      }
    }
  }),
  ({ server }) => Effect.promise(() => new Promise<void>((resolve) => server.close(() => resolve())))
).pipe(Effect.map(({ fake }): FakeBlueBubbles => fake))

const configFor = (fake: FakeBlueBubbles, port: number, extra: Partial<typeof Config.Config.Encoded>) =>
  Schema.decodeSync(Config.Config)({
    session: "imessage",
    server: fake.url,
    password: "s3cret",
    allow: ["+15551234567"],
    owner: "+15551234567",
    port,
    ...extra
  })

const deliverHook = (hook: string, data: Sent) =>
  fetch(hook, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "new-message", data })
  })

const text = (hook: string, from: string, body: string) => deliverHook(hook, message(from, body, 0))

interface RecordedGroupTurn {
  readonly session: string
  readonly thread: string
  readonly context: string | undefined
  readonly message: Thread.Message
  readonly commands: Thread.Commands
  readonly hasObserver: boolean
}

const scriptedEld = (
  reply: (
    thread: Thread.Name,
    message: Thread.Message,
    onEvent: Option.Option<Thread.TurnObserver>
  ) => Effect.Effect<Thread.Reply>,
  steers: (message: Thread.Message) => boolean = () => false
) =>
  Effect.gen(function*() {
    const turns = yield* Ref.make<
      ReadonlyArray<{ readonly thread: string; readonly text: string; readonly images: ReadonlyArray<Thread.Image> }>
    >([])

    const groupTurns = yield* Ref.make<ReadonlyArray<RecordedGroupTurn>>([])
    const steered = yield* Ref.make<ReadonlyArray<Thread.Message>>([])
    const groupSteered = yield* Ref.make<ReadonlyArray<Thread.Message>>([])
    const heard = yield* Ref.make<ReadonlyArray<{ readonly thread: string; readonly text: string }>>([])

    const fs = yield* FileSystem.FileSystem
    const storage = Directory.make(yield* fs.makeTempDirectoryScoped())

    const eld: Extension.Eld = {
      storage,
      note: () => Effect.void,
      emit: () => Effect.die("no signals in these tests"),
      steer: Effect.fn("steer")(function*(session, _thread, said) {
        const ok = steers(said)

        if (ok) {
          yield* Ref.update(session === "imessage-group" ? groupSteered : steered, (all) => [...all, said])
        }

        return Thread.Steered.make(ok)
      }),
      cancel: () => Effect.die("no signals in these tests"),
      turn: Effect.fn("turn")(function*(request) {
        if (request.session === "imessage-group") {
          yield* Ref.update(groupTurns, (all) => [
            ...all,
            {
              session: request.session,
              thread: request.thread,
              context: Option.getOrUndefined(request.context),
              message: request.message,
              commands: request.commands,
              hasObserver: Option.isSome(request.onEvent)
            }
          ])
        } else {
          yield* Ref.update(turns, (all) => [
            ...all,
            { thread: request.thread, text: request.message.text, images: request.message.images }
          ])
        }

        return yield* reply(request.thread, request.message, request.onEvent)
      }),
      hear: Effect.fn("hear")(function*(_session, thread, heardText) {
        yield* Ref.update(heard, (all) => [...all, { thread, text: heardText }])
      })
    }

    return { eld, turns, groupTurns, steered, groupSteered, heard }
  })

const listening = (
  fake: FakeBlueBubbles,
  eld: Extension.Eld,
  extra: Partial<typeof Config.Config.Encoded> = {}
) =>
  Effect.gen(function*() {
    const port = yield* Effect.promise(freePort)
    const fiber = yield* Listener.listen(configFor(fake, port, extra), eld).pipe(Effect.scoped, Effect.forkScoped)
    const hook = yield* Effect.promise(() => fake.registered)

    return { fiber, hook }
  })

const testHome = Layer.succeed(
  Home,
  Home.of({
    root: Directory.make("/home/test/.eld"),
    settings: File.make("/home/test/.eld/eld.json"),
    secrets: File.make("/home/test/.eld/secrets.json"),
    jobs: Directory.make("/home/test/.eld/jobs"),
    state: File.make("/home/test/.eld/state.json"),
    signals: Directory.make("/home/test/.eld/signals"),
    calibration: Directory.make("/home/test/.eld/calibration"),
    sessions: Directory.make("/home/test/.eld/sessions"),
    runs: Directory.make("/home/test/.eld/runs"),
    socket: File.make("/home/test/.eld/eld.sock"),
    cwd: Directory.make("/home/test")
  })
)

const services = <E>(
  effect: Effect.Effect<void, E, NodeServices.NodeServices | HttpClient.HttpClient | Home | Scope.Scope>
) => effect.pipe(Effect.scoped, Effect.provide(Layer.mergeAll(FetchHttpClient.layer, NodeServices.layer, testHome)))

const remember = Effect.fn(function*(eld: Extension.Eld, minutesAgo: number) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  yield* fs.writeFileString(
    path.join(eld.storage, "seen.json"),
    JSON.stringify({ after: Date.now() - minutesAgo * 60_000 })
  )
})

const settle = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 100)))

const groupExtra: Partial<typeof Config.Config.Encoded> = {
  groupSession: "imessage-group",
  trusted: ["+15557654321"],
  people: {
    "+15551234567": "Alex",
    "+15557654321": "Sam"
  }
}

describe("Listener", () => {
  it.live("answers an allowed text in its chat with the model's reply", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const { eld, turns } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("**hi** there")))
      const { hook } = yield* listening(fake, eld)

      expect(hook).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/eld\/[0-9a-f]{48}$/)

      yield* Effect.promise(() => text(hook, "+15551234567", "hello"))
      yield* Effect.promise(() => fake.delivered(1))

      expect(yield* Ref.get(turns)).toEqual([{ thread: "+15551234567", text: "hello", images: [] }])
      expect(fake.sent).toEqual([{ chatGuid: "iMessage;-;+15551234567", message: "hi there" }])
    })))

  it.live("answers through the shortcut instead of BlueBubbles when one is set", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const shortcuts = yield* fakeShortcuts(0)
      const { eld } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("hi there")))

      const { hook } = yield* listening(fake, eld, { shortcut: "send a text" }).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, shortcuts.spawner)
      )

      yield* Effect.promise(() => text(hook, "+15551234567", "hello"))

      const runs = yield* Ref.get(shortcuts.runs).pipe(
        Effect.repeat({ until: (all) => all.length > 0, schedule: Schedule.spaced("10 millis") })
      )

      expect(runs.map((run) => run.input)).toEqual([{ to: "+15551234567", text: "hi there" }])
      expect(fake.sent).toEqual([])
    })))

  it.live("answers a text that arrived while it was down, once it starts", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const { eld, turns } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("sorry, I was away")))

      yield* remember(eld, 60)
      fake.history.push(message("+15551234567", "while you were out", 30))

      yield* listening(fake, eld)
      yield* Effect.promise(() => fake.delivered(1))

      expect(yield* Ref.get(turns)).toEqual([{ thread: "+15551234567", text: "while you were out", images: [] }])
    })))

  it.live("answers a text once, even if it arrives by catch-up and by webhook", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const { eld, turns } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("ok")))
      const missed = message("+15551234567", "the same text", 1, "same-guid")

      yield* remember(eld, 60)
      fake.history.push(missed)

      const { hook } = yield* listening(fake, eld)

      yield* Effect.promise(() => fake.delivered(1))
      yield* Effect.promise(() => deliverHook(hook, missed))
      yield* Effect.promise(() => text(hook, "+15551234567", "something new"))
      yield* Effect.promise(() => fake.delivered(2))

      expect((yield* Ref.get(turns)).map((turn) => turn.text)).toEqual(["the same text", "something new"])
    })))

  it.live("answers nothing old the first time it starts", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const { eld, turns } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("ok")))

      fake.history.push(message("+15551234567", "from before eld", 30))

      const { hook } = yield* listening(fake, eld)

      yield* settle
      yield* Effect.promise(() => text(hook, "+15551234567", "hello"))
      yield* Effect.promise(() => fake.delivered(1))

      expect((yield* Ref.get(turns)).map((turn) => turn.text)).toEqual(["hello"])
    })))

  it.live("never catches up on texts older than a day", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const { eld, turns } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("ok")))

      yield* remember(eld, 3 * 24 * 60)
      fake.history.push(message("+15551234567", "two days ago", 2 * 24 * 60))
      fake.history.push(message("+15551234567", "an hour ago", 60))

      yield* listening(fake, eld)
      yield* Effect.promise(() => fake.delivered(1))
      yield* settle

      expect((yield* Ref.get(turns)).map((turn) => turn.text)).toEqual(["an hour ago"])
    })))

  it.live("never answers someone who isn't on the allowlist", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const { eld, turns } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("hi")))
      const { hook } = yield* listening(fake, eld)

      const response = yield* Effect.promise(() => text(hook, "+15559999999", "hello"))

      expect(response.status).toBe(204)
      expect(yield* Ref.get(turns)).toEqual([])
      expect(fake.sent).toEqual([])
    })))

  it.live("batches texts that arrive during a turn into the next one", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const gate = yield* Latch.make(false)

      const { eld, turns } = yield* scriptedEld((_, said) =>
        said.text === "first"
          ? gate.await.pipe(Effect.as(Thread.Reply.make("one")))
          : Effect.succeed(Thread.Reply.make("two"))
      )

      const { hook } = yield* listening(fake, eld)

      yield* Effect.promise(() => text(hook, "+15551234567", "first"))
      yield* Effect.promise(() => text(hook, "+15551234567", "second"))
      yield* Effect.promise(() => text(hook, "+15551234567", "third"))
      yield* gate.open
      yield* Effect.promise(() => fake.delivered(2))

      expect((yield* Ref.get(turns)).map((turn) => turn.text)).toEqual(["first", "second\nthird"])
    })))

  it.live("steers a text into the turn that's running instead of queueing it", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const gate = yield* Latch.make(false)

      const { eld, turns } = yield* scriptedEld(
        (_, said) =>
          said.text === "first"
            ? gate.await.pipe(Effect.as(Thread.Reply.make("one")))
            : Effect.succeed(Thread.Reply.make("two")),
        (said) => said.text === "actually, make it tuesday"
      )

      const { hook } = yield* listening(fake, eld)

      yield* Effect.promise(() => text(hook, "+15551234567", "first"))
      yield* Effect.promise(() => text(hook, "+15551234567", "actually, make it tuesday"))
      yield* gate.open
      yield* Effect.promise(() => fake.delivered(1))

      expect((yield* Ref.get(turns)).map((turn) => turn.text)).toEqual(["first"])
    })))

  it.live("tells the chat when it couldn't answer, without the text", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const { eld } = yield* scriptedEld(() => Effect.die("boom"))

      const failing: Extension.Eld = {
        ...eld,
        turn: () => Effect.fail(FileError.invalid("eld.json", "a test failure"))
      }

      const { hook } = yield* listening(fake, failing)

      yield* Effect.promise(() => text(hook, "+15551234567", "my secret plan"))
      yield* Effect.promise(() => fake.delivered(1))

      expect(fake.sent[0]?.message).toContain("eld couldn't answer that")
      expect(fake.sent[0]?.message).not.toContain("secret plan")
    })))

  it.live("tells the model which text a reply or tapback is about", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const { eld, turns } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("")))
      const { hook } = yield* listening(fake, eld)

      fake.history.push({ ...message("+15551234567", "the morning brief", 5, "brief"), isFromMe: true })

      yield* Effect.promise(() =>
        deliverHook(hook, { ...message("+15551234567", "more on this", 0), threadOriginatorGuid: "brief" })
      )
      yield* Effect.promise(() =>
        deliverHook(hook, {
          ...message("+15551234567", "Loved “the morning brief”", 0),
          associatedMessageType: "love",
          associatedMessageGuid: "p:0/brief"
        })
      )
      yield* Effect.promise(() =>
        deliverHook(hook, { ...message("+15551234567", "and this?", 0), threadOriginatorGuid: "gone" })
      )

      const seen = yield* Ref.get(turns).pipe(
        Effect.map((all) => all.flatMap((turn) => turn.text.split("\n").filter((line) => line !== ""))),
        Effect.repeat({ until: (lines) => lines.length >= 5, schedule: Schedule.spaced("10 millis") })
      )

      expect(seen).toEqual([
        "[Replying to your message “the morning brief”]",
        "more on this",
        "[They loved your message “the morning brief”]",
        "[Replying to an earlier message]",
        "and this?"
      ])
      expect(fake.sent).toEqual([])
    })))

  it.live("sends a separate trace bubble right before the reply when trace is enabled", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles

      const { eld } = yield* scriptedEld((_thread, _said, onEvent) =>
        Effect.sync(() => {
          Option.map(onEvent, (notify) => {
            notify(Thread.TurnEvent.cases.ToolStarted.make({
              id: Thread.CallId.make("c1"),
              tool: Settings.ToolName.make("read"),
              input: Thread.ToolInput.make({ path: "/home/test/ontology/tasks/groceries.md" })
            }))
            notify(Thread.TurnEvent.cases.ToolStarted.make({
              id: Thread.CallId.make("c2"),
              tool: Settings.ToolName.make("edit"),
              input: Thread.ToolInput.make({ path: "ontology/tasks/groceries.md" })
            }))
          })

          return Thread.Reply.make("Added oat milk.")
        })
      )

      const { hook } = yield* listening(fake, eld, { trace: true })

      yield* Effect.promise(() => text(hook, "+15551234567", "add oat milk"))
      yield* Effect.promise(() => fake.delivered(2))

      expect(fake.sent).toEqual([
        {
          chatGuid: "iMessage;-;+15551234567",
          message: "> read ontology/tasks/groceries.md\n> edit ontology/tasks/groceries.md"
        },
        {
          chatGuid: "iMessage;-;+15551234567",
          message: "Added oat milk."
        }
      ])
    })))

  it.live("keeps tool calls quiet when trace is off", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles

      const { eld } = yield* scriptedEld((_thread, _said, onEvent) =>
        Effect.sync(() => {
          Option.map(onEvent, (notify) => {
            notify(Thread.TurnEvent.cases.ToolStarted.make({
              id: Thread.CallId.make("c1"),
              tool: Settings.ToolName.make("edit"),
              input: Thread.ToolInput.make({ path: "ontology/tasks/groceries.md" })
            }))
          })

          return Thread.Reply.make("Added oat milk.")
        })
      )

      const { hook } = yield* listening(fake, eld)

      yield* Effect.promise(() => text(hook, "+15551234567", "add oat milk"))
      yield* Effect.promise(() => fake.delivered(1))
      yield* settle

      expect(fake.sent).toEqual([{ chatGuid: "iMessage;-;+15551234567", message: "Added oat milk." }])
    })))

  it.live("downloads image attachments from BlueBubbles and passes them to the model", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0])

      fake.files.set("at_0/photo", { bytes: jpeg, contentType: "image/jpeg" })

      const { eld, turns } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("that's a monstera")))
      const { hook } = yield* listening(fake, eld)

      yield* Effect.promise(() =>
        deliverHook(hook, {
          ...message("+15551234567", "", 0),
          text: "\ufffc",
          attachments: [{ guid: "at_0/photo", mimeType: "image/heic", uti: "public.heic", totalBytes: jpeg.length }]
        })
      )
      yield* Effect.promise(() => fake.delivered(1))

      expect(yield* Ref.get(turns)).toEqual([
        {
          thread: "+15551234567",
          text: "[Sent an image]",
          images: [{ data: jpeg.toString("base64"), mimeType: "image/jpeg" }]
        }
      ])
      expect(fake.sent).toEqual([{ chatGuid: "iMessage;-;+15551234567", message: "that's a monstera" }])
    })))

  it.live("batches images with queued messages and steers with images mid-turn", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const gate = yield* Latch.make(false)
      const one = Buffer.from([1, 2, 3])
      const two = Buffer.from([4, 5, 6])

      fake.files.set("a1", { bytes: one, contentType: "image/png" })
      fake.files.set("a2", { bytes: two, contentType: "image/webp" })

      const { eld, turns, steered } = yield* scriptedEld(
        (_, said) =>
          said.text === "first"
            ? gate.await.pipe(Effect.as(Thread.Reply.make("one")))
            : Effect.succeed(Thread.Reply.make("two")),
        (said) => said.text === "steer photo"
      )

      const { hook } = yield* listening(fake, eld)

      yield* Effect.promise(() => text(hook, "+15551234567", "first"))
      yield* Effect.promise(() =>
        deliverHook(hook, {
          ...message("+15551234567", "steer photo", 0),
          attachments: [{ guid: "a1", mimeType: "image/png" }]
        })
      )
      yield* Effect.promise(() =>
        deliverHook(hook, {
          ...message("+15551234567", "queued caption", 0),
          attachments: [{ guid: "a2", mimeType: "image/webp" }]
        })
      )
      yield* gate.open
      yield* Effect.promise(() => fake.delivered(2))

      expect(yield* Ref.get(steered)).toEqual([
        { text: "steer photo", images: [{ data: one.toString("base64"), mimeType: "image/png" }] }
      ])
      expect(yield* Ref.get(turns)).toEqual([
        { thread: "+15551234567", text: "first", images: [] },
        {
          thread: "+15551234567",
          text: "queued caption",
          images: [{ data: two.toString("base64"), mimeType: "image/webp" }]
        }
      ])
    })))

  it.live("catches up on missed image messages and handles missing or oversized attachments gracefully", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47])

      fake.files.set("good", { bytes: png, contentType: "image/png" })
      fake.files.set("huge", { bytes: png, contentType: "image/png" })

      const { eld, turns } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("noted")))

      yield* remember(eld, 60)
      fake.history.push({
        ...message("+15551234567", "missed photo", 10, "missed-img"),
        attachments: [{ guid: "good", mimeType: "image/png" }]
      })

      const { hook } = yield* listening(fake, eld)

      yield* Effect.promise(() => fake.delivered(1))
      yield* Effect.promise(() =>
        deliverHook(hook, {
          ...message("+15551234567", "", 0),
          text: null,
          attachments: [
            { guid: "missing", mimeType: "image/jpeg" },
            { guid: "huge", mimeType: "image/jpeg", totalBytes: 30 * 1024 * 1024 }
          ]
        })
      )
      yield* Effect.promise(() => fake.delivered(2))

      expect(fake.queryWith).toEqual([["chat", "attachment"]])
      expect(fake.downloaded).toEqual(["good", "missing"])
      expect(yield* Ref.get(turns)).toEqual([
        {
          thread: "+15551234567",
          text: "missed photo",
          images: [{ data: png.toString("base64"), mimeType: "image/png" }]
        },
        {
          thread: "+15551234567",
          text: "[They sent 2 images, but eld couldn't download them]",
          images: []
        }
      ])
    })))

  it.live("asks BlueBubbles for attachments when quoting an image-only message", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const { eld, turns } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("got it")))
      const { hook } = yield* listening(fake, eld)

      fake.history.push({
        ...message("+15551234567", "", 5, "img-msg"),
        text: null,
        isFromMe: false,
        attachments: [{ guid: "at_img", mimeType: "image/jpeg" }]
      })

      yield* Effect.promise(() =>
        deliverHook(hook, { ...message("+15551234567", "this one", 0), threadOriginatorGuid: "img-msg" })
      )
      yield* Effect.promise(() => fake.delivered(1))

      expect(fake.findWith).toEqual(["attachment"])
      expect((yield* Ref.get(turns)).map((turn) => turn.text)).toEqual(["[Replying to their image]\n\nthis one"])
    })))

  it.live("passively hears non-mention group messages without waking the model", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const chatGuid = "iMessage;+;chat-sam"

      fake.chats.set(chatGuid, ["+15551234567", "+15557654321"])

      const { eld, groupTurns, heard } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("should not reply")))
      const { hook } = yield* listening(fake, eld, groupExtra)

      yield* Effect.promise(() => deliverHook(hook, groupMessage(chatGuid, "+15557654321", "what about Thai food?")))
      yield* settle

      expect(yield* Ref.get(heard)).toEqual([{ thread: "sam", text: "[Sam] what about Thai food?" }])
      expect(yield* Ref.get(groupTurns)).toEqual([])
      expect(fake.sent).toEqual([])
      expect(fake.chatLookups).toEqual([{ guid: chatGuid, include: "participants" }])
    })))

  it.live("wakes on group mention, suppresses traces even when trace is enabled, and replies to the group", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const chatGuid = "iMessage;+;chat-sam"

      fake.chats.set(chatGuid, ["+15551234567", "+15557654321"])

      const { eld, groupTurns } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("Thai sounds great!")))
      const { hook } = yield* listening(fake, eld, { ...groupExtra, trace: true })

      yield* Effect.promise(() => deliverHook(hook, groupMessage(chatGuid, "+15557654321", "hey eld, Thai or sushi?")))
      yield* Effect.promise(() => fake.delivered(1))

      expect(yield* Ref.get(groupTurns)).toEqual([
        {
          session: "imessage-group",
          thread: "sam",
          context:
            "This is a group chat with Alex, Sam through bluebubbles. Each message is prefixed with its speaker as [Name].",
          message: { text: "[Sam] hey eld, Thai or sushi?", images: [] },
          commands: "denied",
          hasObserver: false
        }
      ])
      expect(fake.sent).toEqual([{ chatGuid, message: "Thai sounds great!" }])
    })))

  it.live("wakes on a group reply to eld's message with speaker and target attribution", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const chatGuid = "iMessage;+;chat-sam"

      fake.chats.set(chatGuid, ["+15551234567", "+15557654321"])
      fake.history.push(groupMessage(chatGuid, "+15551234567", "Thai at 7?", { guid: "eld-msg", isFromMe: true }))

      const { eld, groupTurns } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("booked it")))
      const { hook } = yield* listening(fake, eld, groupExtra)

      yield* Effect.promise(() =>
        deliverHook(hook, groupMessage(chatGuid, "+15557654321", "yes please", { threadOriginatorGuid: "eld-msg" }))
      )
      yield* Effect.promise(() => fake.delivered(1))

      expect(yield* Ref.get(groupTurns)).toEqual([
        {
          session: "imessage-group",
          thread: "sam",
          context:
            "This is a group chat with Alex, Sam through bluebubbles. Each message is prefixed with its speaker as [Name].",
          message: { text: "[Sam replying to your message “Thai at 7?”]\n\nyes please", images: [] },
          commands: "denied",
          hasObserver: false
        }
      ])
      expect(fake.sent).toEqual([{ chatGuid, message: "booked it" }])
    })))

  it.live("runs owner slash commands in groups without steering and with commands allowed", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const chatGuid = "iMessage;+;chat-sam"

      fake.chats.set(chatGuid, ["+15551234567", "+15557654321"])

      const { eld, groupTurns, groupSteered } = yield* scriptedEld(
        () => Effect.succeed(Thread.Reply.make("Started a new conversation.")),
        () => true
      )

      const { hook } = yield* listening(fake, eld, groupExtra)

      yield* Effect.promise(() => deliverHook(hook, groupMessage(chatGuid, "+15551234567", "/new")))
      yield* Effect.promise(() => fake.delivered(1))

      expect(yield* Ref.get(groupSteered)).toEqual([])
      expect(yield* Ref.get(groupTurns)).toEqual([
        {
          session: "imessage-group",
          thread: "sam",
          context:
            "This is a group chat with Alex, Sam through bluebubbles. Each message is prefixed with its speaker as [Name].",
          message: { text: "/new", images: [] },
          commands: "allowed",
          hasObserver: false
        }
      ])
      expect(fake.sent).toEqual([{ chatGuid, message: "Started a new conversation." }])
    })))

  it.live("blocks a group chat immediately if an untrusted participant is added mid-conversation", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const chatGuid = "iMessage;+;chat-sam"

      fake.chats.set(chatGuid, ["+15551234567", "+15557654321"])

      const { eld, groupTurns, heard } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("hi Sam")))
      const { hook } = yield* listening(fake, eld, groupExtra)

      yield* Effect.promise(() => deliverHook(hook, groupMessage(chatGuid, "+15557654321", "eld hello")))
      yield* Effect.promise(() => fake.delivered(1))

      fake.chats.set(chatGuid, ["+15551234567", "+15557654321", "+15559999999"])

      yield* Effect.promise(() => deliverHook(hook, groupMessage(chatGuid, "+15557654321", "eld are you still here?")))
      yield* Effect.promise(() => deliverHook(hook, groupMessage(chatGuid, "+15557654321", "just chatting")))
      yield* settle

      expect(fake.chatLookups).toHaveLength(3)
      expect(yield* Ref.get(groupTurns)).toHaveLength(1)
      expect(yield* Ref.get(heard)).toEqual([])
      expect(fake.sent).toEqual([{ chatGuid, message: "hi Sam" }])
    })))

  it.live("does not look up replied-to messages for untrusted groups and fails closed on chat 404", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const untrustedGuid = "iMessage;+;chat-untrusted"
      const missingGuid = "iMessage;+;chat-missing"

      fake.chats.set(untrustedGuid, ["+15551234567", "+15557654321", "+15559999999"])
      fake.history.push(groupMessage(untrustedGuid, "+15551234567", "secret", { guid: "orig-1", isFromMe: true }))

      const { eld, groupTurns, heard } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("should not reply")))
      const { hook } = yield* listening(fake, eld, groupExtra)

      yield* Effect.promise(() =>
        deliverHook(
          hook,
          groupMessage(untrustedGuid, "+15557654321", "eld reply", { threadOriginatorGuid: "orig-1" })
        )
      )
      yield* Effect.promise(() =>
        deliverHook(
          hook,
          groupMessage(missingGuid, "+15557654321", "eld reply", { threadOriginatorGuid: "orig-1" })
        )
      )
      yield* settle

      expect(fake.chatLookups).toEqual([
        { guid: untrustedGuid, include: "participants" },
        { guid: missingGuid, include: "participants" }
      ])
      expect(fake.findWith).toEqual([])
      expect(yield* Ref.get(groupTurns)).toEqual([])
      expect(yield* Ref.get(heard)).toEqual([])
      expect(fake.sent).toEqual([])
    })))

  it.live("sends group replies through the shortcut with all group recipients when shortcut is set", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const shortcuts = yield* fakeShortcuts(0)
      const chatGuid = "iMessage;+;chat-sam"

      fake.chats.set(chatGuid, ["+15551234567", "+15557654321"])

      const { eld } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("see you at 7")))

      const { hook } = yield* listening(fake, eld, { ...groupExtra, shortcut: "eld send" }).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, shortcuts.spawner)
      )

      yield* Effect.promise(() => deliverHook(hook, groupMessage(chatGuid, "+15557654321", "eld confirm 7pm")))

      const runs = yield* Ref.get(shortcuts.runs).pipe(
        Effect.repeat({ until: (all) => all.length > 0, schedule: Schedule.spaced("10 millis") })
      )

      expect(runs.map((run) => run.input)).toEqual([
        { to: ["+15551234567", "+15557654321"], text: "see you at 7" }
      ])
      expect(fake.sent).toEqual([])
    })))

  it.live("removes its webhook when it stops", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const { eld } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("hi")))
      const { fiber } = yield* listening(fake, eld)

      expect(fake.webhooks.size).toBe(1)

      yield* Fiber.interrupt(fiber)

      expect(fake.webhooks.size).toBe(0)
    })))
})
