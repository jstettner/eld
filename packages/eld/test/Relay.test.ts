import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Option, Path } from "effect"
import { FetchHttpClient } from "effect/http"
import { Extension, Job, Settings, Thread, Time } from "eld"
import * as Decision from "eld/Decision/Decision"
import * as DecisionFiles from "eld/Decision/DecisionFiles"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import * as Relay from "eld/Relay"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"
import * as ThreadFiles from "eld/Thread/ThreadFiles"
import { fileURLToPath } from "node:url"
import { seen } from "./fixtures/RecordingExtension.ts"

const fixture = fileURLToPath(new URL("./fixtures/RecordingExtension.ts", import.meta.url))

const withListener = {
  sessions: { imessage: {} },
  listeners: [{ module: fixture, session: "imessage", config: { failFirst: false, threads: [] } }]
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

      yield* Relay.serve().pipe(Effect.provideService(Home, home))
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

      yield* Relay.serve().pipe(Effect.provideService(Home, home))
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

      yield* Relay.serve().pipe(Effect.provideService(Home, home))

      const error = yield* Relay.send(Option.none(), Thread.Text.make("hi"), []).pipe(
        Effect.provideService(Home, home),
        Effect.flip
      )

      expect(error._tag).toBe("NoListener")
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("takes over a socket left behind, and lets only its own account connect", () =>
    Effect.gen(function*() {
      seen.length = 0

      const fs = yield* FileSystem.FileSystem
      const home = yield* homeIn(withListener)

      yield* fs.writeFileString(home.socket, "")
      yield* Relay.serve().pipe(Effect.provideService(Home, home))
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
        yield* Relay.serve()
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
})
