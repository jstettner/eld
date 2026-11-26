import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Option, Path } from "effect"
import { Job, Thread } from "eld"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import * as Command from "eld/Thread/Command"
import * as ThreadFiles from "eld/Thread/ThreadFiles"

const text = (raw: string) => Thread.Text.make(raw)

describe("Command.parse", () => {
  it("knows /new and /status, in any case and with spaces around them", () => {
    expect(Command.parse(text("/new"))).toEqual(Option.some(Command.Command.cases.New.make({})))
    expect(Command.parse(text("  /STATUS \n"))).toEqual(Option.some(Command.Command.cases.Status.make({})))
  })

  it("leaves anything else to the model", () => {
    for (const each of ["/new please", "/newer", "new", "what's /status mean?"]) {
      expect(Command.parse(text(each))).toEqual(Option.none())
    }
  })
})

describe("Command.describe", () => {
  it("says the context isn't known before the model has answered", () => {
    const reply = Command.describe({
      thinking: "high",
      context: Command.Context.cases.Unknown.make({}),
      messages: Command.Messages.make(0)
    })

    expect(reply).toContain("pi's default")
    expect(reply).toContain("not known until the model answers once")
  })
})

describe("ThreadFiles.retire", () => {
  it.effect("moves the thread's conversation aside and keeps its notes for the next one", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fs.makeTempDirectoryScoped()

      const home = Home.of({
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

      const session = Job.SessionName.make("imessage")
      const thread = Thread.Name.make("+15551234567")
      const folder = path.join(root, "sessions", "imessage", "+15551234567")

      yield* fs.makeDirectory(folder, { recursive: true })
      yield* fs.writeFileString(path.join(folder, "2026-11-26T06-28-21Z_abc.jsonl"), "{}\n")
      yield* fs.writeFileString(path.join(folder, "notes.jsonl"), "{}\n")

      yield* ThreadFiles.retire(session, thread).pipe(Effect.provideService(Home, home))

      expect((yield* fs.readDirectory(folder)).toSorted()).toEqual(["notes.jsonl", "previous"])
      expect(yield* fs.readDirectory(path.join(folder, "previous"))).toEqual(["2026-11-26T06-28-21Z_abc.jsonl"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
