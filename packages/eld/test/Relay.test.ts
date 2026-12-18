import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Cause, Effect, Exit, Fiber, FileSystem, Latch, Layer, Option, Path, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { Rpc, RpcClient, RpcGroup } from "effect/rpc"
import { Extension, Job, Settings, Thread, Time } from "eld"
import * as Decision from "eld/Decision/Decision"
import * as DecisionFiles from "eld/Decision/DecisionFiles"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import * as Relay from "eld/Relay"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"
import * as ThreadFiles from "eld/Thread/ThreadFiles"
import { createConnection } from "node:net"
import { fileURLToPath } from "node:url"
import * as OperationSensor from "./fixtures/OperationSensor.ts"
import { seen as opsSeen } from "./fixtures/OperationSensor.ts"
import { seen } from "./fixtures/RecordingExtension.ts"

const fixture = fileURLToPath(new URL("./fixtures/RecordingExtension.ts", import.meta.url))

const opsFixture = fileURLToPath(new URL("./fixtures/OperationSensor.ts", import.meta.url))

const withOpsSensor = {
  sessions: {},
  packages: {
    [OperationSensor.PACKAGE]: { module: opsFixture, config: { allowed: ["alpha"] } }
  }
}

const withListener = {
  sessions: { imessage: {} },
  packages: {
    recording: { module: fixture, config: { failFirst: false, threads: [] } }
  }
}

const homeIn = Effect.fn(function*(settings: typeof Settings.Settings.Encoded) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* fs.makeTempDirectoryScoped()

  yield* fs.writeFileString(path.join(root, "eld.json"), JSON.stringify(settings))

  return Home.of({
    root: Directory.make(root),
    settings: File.make(path.join(root, "eld.json")),
    secrets: File.make(path.join(root, "secrets.json")),
    jobs: Directory.make(path.join(root, "jobs")),
    state: File.make(path.join(root, "state.json")),
    signals: Directory.make(path.join(root, "signals")),
    calibration: Directory.make(path.join(root, "calibration")),
    sessions: Directory.make(path.join(root, "sessions")),
    runs: Directory.make(path.join(root, "runs")),
    socket: File.make(path.join(root, "eld.sock")),
    cwd: Directory.make(root)
  })
})

const services = Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer)

const recipient = Extension.Recipient.make("+15551234567")

describe("Relay", () => {
  it.live("sends through the serving process's listener and leaves a note for the chat", () =>
    Effect.gen(function*() {
      seen.length = 0

      const home = yield* homeIn(withListener)
      const text = Thread.Text.make("Your 3pm moved to 4.")

      yield* Relay.serve(Effect.void).pipe(Effect.provideService(Home, home))
      yield* Relay.send(Option.some(recipient), text, []).pipe(Effect.provideService(Home, home))

      expect(seen).toEqual(["sent Your 3pm moved to 4. to +15551234567"])

      const notes = yield* ThreadFiles.take(Job.SessionName.make("imessage"), Thread.nameOf(recipient)).pipe(
        Effect.provideService(Home, home)
      )

      expect(notes.map((note) => note.text)).toEqual([text])
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("sends to the listener's home when no one is named", () =>
    Effect.gen(function*() {
      seen.length = 0

      const home = yield* homeIn(withListener)

      yield* Relay.serve(Effect.void).pipe(Effect.provideService(Home, home))
      yield* Relay.send(Option.none(), Thread.Text.make("hi"), []).pipe(Effect.provideService(Home, home))

      expect(seen).toEqual(["sent hi to home"])
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("tells the sender eld isn't running when nothing serves the socket", () =>
    Effect.gen(function*() {
      const home = yield* homeIn(withListener)

      const error = yield* Relay.send(Option.none(), Thread.Text.make("hi"), []).pipe(
        Effect.provideService(Home, home),
        Effect.flip
      )

      expect(error._tag).toBe("RelayError")
      expect(error.message).toContain("eld start")
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("hands the serving process's failure back to the sender", () =>
    Effect.gen(function*() {
      const home = yield* homeIn({ sessions: {} })

      yield* Relay.serve(Effect.void).pipe(Effect.provideService(Home, home))

      const error = yield* Relay.send(Option.none(), Thread.Text.make("hi"), []).pipe(
        Effect.provideService(Home, home),
        Effect.flip
      )

      expect(error._tag).toBe("NoChannel")
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("takes over a socket left behind, and lets only its own account connect", () =>
    Effect.gen(function*() {
      seen.length = 0

      const fs = yield* FileSystem.FileSystem
      const home = yield* homeIn(withListener)

      yield* fs.writeFileString(home.socket, "")
      yield* Relay.serve(Effect.void).pipe(Effect.provideService(Home, home))
      yield* Relay.send(Option.none(), Thread.Text.make("hi"), []).pipe(Effect.provideService(Home, home))

      expect(seen).toEqual(["sent hi to home"])
      expect((yield* fs.stat(home.socket)).mode & 0o777).toBe(0o600)
    }).pipe(Effect.scoped, Effect.provide(services)))
  it.live("records that they were told about a subject, and refuses to tell them again until something new arrives", () =>
    Effect.gen(function*() {
      seen.length = 0

      const home = yield* homeIn(withListener)
      const subject = Signal.Subject.make("gmail:me@example.com/1")
      const send = (text: string) => Relay.send(Option.none(), Thread.Text.make(text), [subject])

      const outcome = yield* Effect.gen(function*() {
        yield* Relay.serve(Effect.void)
        yield* send("first")

        const refused = yield* Effect.flip(send("again"))

        yield* DecisionFiles.append([
          Decision.Entry.cases.Arrived.make({
            subject,
            at: Time.EpochMillis.make(Date.now() + 1),
            kind: Kind.Kind.make("google/mail")
          })
        ])
        yield* send("after a reply")

        return { refused, decided: (yield* DecisionFiles.all()).filter(Decision.Entry.guards.Decided) }
      }).pipe(Effect.provideService(Home, home))

      expect(seen).toEqual(["sent first to home", "sent after a reply to home"])
      expect(outcome.refused._tag).toBe("Repeated")
      expect(outcome.refused.message).toContain(subject)
      expect(outcome.decided.map((entry) => [entry.subject, entry.disposition._tag])).toEqual([
        [subject, "Told"],
        [subject, "Told"]
      ])
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("reports the serving process's pid and start time, and refuses a second daemon without stomping the socket", () =>
    Effect.gen(function*() {
      seen.length = 0

      const home = yield* homeIn(withListener)

      const missing = yield* Relay.status().pipe(Effect.provideService(Home, home), Effect.flip)

      expect(missing._tag).toBe("RelayError")

      yield* Relay.serve(Effect.void).pipe(Effect.provideService(Home, home))

      const running = yield* Relay.status().pipe(Effect.provideService(Home, home))

      expect(running.pid).toBe(process.pid)
      expect(running.startedAt).toBeGreaterThan(0)

      const conflict = yield* Relay.serve(Effect.void).pipe(Effect.provideService(Home, home), Effect.flip)

      expect(conflict._tag).toBe("RelayError")
      expect(conflict.reason._tag).toBe("AlreadyRunning")
      expect(conflict.message).toContain("eld restart")

      yield* Relay.send(Option.none(), Thread.Text.make("still alive"), []).pipe(Effect.provideService(Home, home))

      expect(seen).toEqual(["sent still alive to home"])
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("restarts through the socket and waits until a fresh instance answers", () =>
    Effect.gen(function*() {
      const home = yield* homeIn(withListener)
      const firstReady = yield* Latch.make(false)
      const stopFirst = yield* Latch.make(false)
      const firstStopped = yield* Latch.make(false)

      const first = yield* Effect.forkChild(
        Effect.gen(function*() {
          yield* Relay.serve(stopFirst.open)
          yield* firstReady.open
          yield* stopFirst.await
        }).pipe(
          Effect.scoped,
          Effect.ensuring(firstStopped.open),
          Effect.provideService(Home, home)
        )
      )

      yield* firstReady.await

      const respawner = yield* Effect.forkChild(
        Effect.gen(function*() {
          yield* firstStopped.await
          yield* Effect.sleep("5 millis")
          yield* Relay.serve(Effect.void)

          return yield* Effect.never
        }).pipe(Effect.scoped, Effect.provideService(Home, home))
      )

      const outcome = yield* Relay.restart("5 seconds").pipe(Effect.provideService(Home, home))

      yield* Fiber.await(first)
      yield* Fiber.interrupt(respawner)

      expect(Relay.RestartOutcome.guards.Restarted(outcome)).toBe(true)

      if (Relay.RestartOutcome.guards.Restarted(outcome)) {
        expect(outcome.current.startedAt).toBeGreaterThan(outcome.previous.startedAt)
      }
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("reports Stopped when the daemon exits on restart and nothing respawns it", () =>
    Effect.gen(function*() {
      const home = yield* homeIn(withListener)
      const ready = yield* Latch.make(false)
      const stop = yield* Latch.make(false)

      const daemon = yield* Effect.forkChild(
        Effect.gen(function*() {
          yield* Relay.serve(stop.open)
          yield* ready.open
          yield* stop.await
        }).pipe(Effect.scoped, Effect.provideService(Home, home))
      )

      yield* ready.await

      const outcome = yield* Relay.restart("300 millis").pipe(Effect.provideService(Home, home))

      yield* Fiber.await(daemon)

      expect(outcome._tag).toBe("Stopped")
      expect(outcome.previous.pid).toBe(process.pid)
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("calls a package-registered RpcGroup over the socket and decodes typed results and domain errors", () =>
    Effect.gen(function*() {
      opsSeen.length = 0

      const home = yield* homeIn(withOpsSensor)
      const item = OperationSensor.Item.make("alpha")
      const denied = OperationSensor.Item.make("beta")
      const env = Relay.protocol.pipe(Layer.provide(Layer.succeed(Home, home)))

      yield* Relay.serve(Effect.void).pipe(Effect.provideService(Home, home))

      const ok = yield* Effect.flatMap(
        RpcClient.make(OperationSensor.Rpcs),
        (client) => client["ops-sensor/echo"]({ item })
      ).pipe(Effect.scoped, Effect.provide(env))

      expect(ok).toEqual({ echoed: "ok:alpha" })

      const rejected = yield* Effect.flatMap(
        RpcClient.make(OperationSensor.Rpcs),
        (client) => client["ops-sensor/echo"]({ item: denied })
      ).pipe(Effect.scoped, Effect.provide(env), Effect.flip)

      expect(rejected).toBeInstanceOf(OperationSensor.Rejected)
      expect(rejected._tag).toBe("Rejected")
      expect(rejected.message).toContain("beta")
      expect(opsSeen).toEqual(["alpha", "beta"])
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("rejects unconfigured packages, unknown operations, invalid payloads, and reports daemon unavailability", () =>
    Effect.gen(function*() {
      opsSeen.length = 0

      const home = yield* homeIn(withOpsSensor)
      const item = OperationSensor.Item.make("alpha")
      const env = Relay.protocol.pipe(Layer.provide(Layer.succeed(Home, home)))

      const unavailable = yield* Effect.flatMap(
        RpcClient.make(OperationSensor.Rpcs),
        (client) => client["ops-sensor/echo"]({ item })
      ).pipe(Effect.scoped, Effect.provide(env), Effect.flip)

      expect(unavailable._tag).toBe("RpcClientError")
      expect(unavailable.message).toContain("eld start")

      yield* Relay.serve(Effect.void).pipe(Effect.provideService(Home, home))

      const unconfiguredGroup = RpcGroup.make(Rpc.make("ping", { success: Schema.Void })).prefix("not-in-settings/")

      const unconfigured = yield* Effect.flatMap(
        RpcClient.make(unconfiguredGroup),
        (client) => client["not-in-settings/ping"]()
      ).pipe(Effect.scoped, Effect.provide(env), Effect.exit)

      expect(Exit.isFailure(unconfigured)).toBe(true)

      if (Exit.isFailure(unconfigured)) {
        expect(String(Cause.squash(unconfigured.cause))).toContain("Unknown request tag")
      }

      const unknownGroup = RpcGroup.make(Rpc.make("missing", { success: Schema.Void })).prefix("ops-sensor/")

      const unknown = yield* Effect.flatMap(
        RpcClient.make(unknownGroup),
        (client) => client["ops-sensor/missing"]()
      ).pipe(Effect.scoped, Effect.provide(env), Effect.exit)

      expect(Exit.isFailure(unknown)).toBe(true)

      if (Exit.isFailure(unknown)) {
        expect(String(Cause.squash(unknown.cause))).toContain("Unknown request tag")
      }

      const rawEchoGroup = RpcGroup.make(
        Rpc.make("echo", { payload: Schema.Json, success: Schema.Json })
      ).prefix("ops-sensor/")

      const invalid = yield* Effect.flatMap(
        RpcClient.make(rawEchoGroup),
        (client) => client["ops-sensor/echo"]({ item: "" })
      ).pipe(Effect.scoped, Effect.provide(env), Effect.exit)

      expect(Exit.isFailure(invalid)).toBe(true)
      expect(opsSeen).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("drops oversized raw socket frames while staying healthy for subsequent requests", () =>
    Effect.gen(function*() {
      opsSeen.length = 0

      const home = yield* homeIn(withOpsSensor)
      const env = Relay.protocol.pipe(Layer.provide(Layer.succeed(Home, home)))

      yield* Relay.serve(Effect.void).pipe(Effect.provideService(Home, home))

      const closed = yield* Effect.promise(
        () =>
          new Promise<boolean>((resolve) => {
            const client = createConnection(home.socket)

            client.on("error", () => resolve(true))
            client.on("close", () => resolve(true))
            client.write("x".repeat(150_000))
          })
      )

      expect(closed).toBe(true)

      const healthy = yield* Effect.flatMap(
        RpcClient.make(OperationSensor.Rpcs),
        (client) => client["ops-sensor/echo"]({ item: OperationSensor.Item.make("alpha") })
      ).pipe(Effect.scoped, Effect.provide(env))

      expect(healthy).toEqual({ echoed: "ok:alpha" })
    }).pipe(Effect.scoped, Effect.provide(services)))
})
