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

interface FakeBlueBubbles {
  readonly url: string
  readonly webhooks: Map<number, string>
  readonly sent: Array<{ readonly chatGuid: string; readonly message: string }>
  readonly history: Array<Sent>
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

interface Sent {
  readonly guid: string
  readonly text: string
  readonly isFromMe: boolean
  readonly dateCreated: number
  readonly handle: { readonly address: string }
  readonly chats: ReadonlyArray<{ readonly guid: string }>
  readonly threadOriginatorGuid?: string
  readonly associatedMessageType?: string
  readonly associatedMessageGuid?: string
}

type FakeAnswer = string | null | Hook | ReadonlyArray<Hook> | { readonly guid: string } | Sent | ReadonlyArray<Sent>

const message = (from: string, body: string, minutesAgo: number, guid: string = crypto.randomUUID()): Sent => ({
  guid,
  text: body,
  isFromMe: false,
  dateCreated: Date.now() - minutesAgo * 60_000,
  handle: { address: from },
  chats: [{ guid: `iMessage;-;${from}` }]
})

const noop = () => undefined

const fakeBlueBubbles = Effect.acquireRelease(
  Effect.gen(function*() {
    let resolveRegistered: (hook: string) => void = noop
    const registered = new Promise<string>((resolve) => (resolveRegistered = resolve))
    const webhooks = new Map<number, string>()
    const sent: Array<{ chatGuid: string; message: string }> = []
    const history: Array<Sent> = []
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
        const { after } = JSON.parse(await bodyOf(request))

        return answer(history.filter((each) => each.dateCreated > after))
      }

      if (url.pathname.startsWith("/api/v1/message/") && request.method === "GET") {
        const guid = decodeURIComponent(url.pathname.split("/").at(-1) ?? "")
        const known = history.find((each) => each.guid === guid)

        return known === undefined ? response.writeHead(404).end() : answer(known)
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
      fake: { url: `http://127.0.0.1:${port}`, webhooks, sent, history, registered, delivered }
    }
  }),
  ({ server }) => Effect.promise(() => new Promise<void>((resolve) => server.close(() => resolve())))
).pipe(Effect.map(({ fake }): FakeBlueBubbles => fake))

const configFor = (fake: FakeBlueBubbles, port: number, extra: Readonly<Record<string, string | boolean>>) =>
  Schema.decodeSync(Config.Config)({
    server: fake.url,
    password: "s3cret",
    allow: ["+15551234567"],
    home: "+15551234567",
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

const scriptedEld = (
  reply: (
    thread: Thread.Name,
    text: Thread.Text,
    onEvent: Option.Option<Thread.TurnObserver>
  ) => Effect.Effect<Thread.Reply>,
  steers: (text: Thread.Text) => boolean = () => false
) =>
  Effect.gen(function*() {
    const turns = yield* Ref.make<ReadonlyArray<{ readonly thread: string; readonly text: string }>>([])

    const fs = yield* FileSystem.FileSystem
    const storage = Directory.make(yield* fs.makeTempDirectoryScoped())

    const eld: Extension.Eld = {
      storage,
      note: () => Effect.void,
      emit: () => Effect.die("no signals in these tests"),
      steer: (_, said) => Effect.succeed(Thread.Steered.make(steers(said))),
      cancel: () => Effect.die("no signals in these tests"),
      turn: Effect.fn("turn")(function*(thread, said, onEvent) {
        yield* Ref.update(turns, (all) => [...all, { thread, text: said }])

        return yield* reply(thread, said, onEvent)
      })
    }

    return { eld, turns }
  })

const listening = (
  fake: FakeBlueBubbles,
  eld: Extension.Eld,
  extra: Readonly<Record<string, string | boolean>> = {}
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

describe("Listener", () => {
  it.live("answers an allowed text in its chat with the model's reply", () =>
    services(Effect.gen(function*() {
      const fake = yield* fakeBlueBubbles
      const { eld, turns } = yield* scriptedEld(() => Effect.succeed(Thread.Reply.make("**hi** there")))
      const { hook } = yield* listening(fake, eld)

      expect(hook).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/eld\/[0-9a-f]{48}$/)

      yield* Effect.promise(() => text(hook, "+15551234567", "hello"))
      yield* Effect.promise(() => fake.delivered(1))

      expect(yield* Ref.get(turns)).toEqual([{ thread: "+15551234567", text: "hello" }])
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

      expect(yield* Ref.get(turns)).toEqual([{ thread: "+15551234567", text: "while you were out" }])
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
        said === "first"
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
          said === "first"
            ? gate.await.pipe(Effect.as(Thread.Reply.make("one")))
            : Effect.succeed(Thread.Reply.make("two")),
        (said) => said === "actually, make it tuesday"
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
