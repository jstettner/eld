import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FiberMap, FileSystem, Latch, Path, Ref } from "effect"
import { TestClock } from "effect/testing"
import { Trigger } from "eld"
import * as Daemon from "eld/Daemon"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import { Pi } from "eld/Pi"
import { execFileSync } from "node:child_process"

const homeWith = Effect.fn(function*(files: Readonly<Record<string, string>>, settings?: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* fs.makeTempDirectoryScoped()
  const jobs = path.join(root, "jobs")

  yield* fs.makeDirectory(jobs)
  yield* Effect.forEach(Object.entries(files), ([file, text]) => fs.writeFileString(path.join(jobs, file), text))

  if (settings !== undefined) yield* fs.writeFileString(path.join(root, "eld.json"), settings)

  return Home.of({
    root: Directory.make(root),
    settings: File.make(path.join(root, "eld.json")),
    secrets: File.make(path.join(root, "secrets.json")),
    jobs: Directory.make(jobs),
    state: File.make(path.join(root, "state.json")),
    sessions: Directory.make(path.join(root, "sessions")),
    runs: Directory.make(path.join(root, "runs")),
    socket: File.make(path.join(root, "eld.sock")),
    cwd: Directory.make(root)
  })
})

const hourly = { "hourly.md": "---\nevery: 60\n---\nGo.\n" }

const recordingPi = Effect.fn(function*(gate: Latch.Latch) {
  const started = yield* Ref.make<ReadonlyArray<string>>([])
  const loaded = yield* Ref.make<ReadonlyArray<ReadonlyArray<string>>>([])

  const pi = Pi.of({
    turn: Effect.fn("Pi.turn")(function*() {
      return yield* Effect.die("no chats in these tests")
    }),
    fresh: Effect.fn("Pi.fresh")(function*() {
      return yield* Effect.die("no chats in these tests")
    }),
    status: Effect.fn("Pi.status")(function*() {
      return yield* Effect.die("no chats in these tests")
    }),
    run: Effect.fn("Pi.run")(function*(job, session) {
      yield* Ref.update(started, (names) => [...names, job.name])
      yield* Ref.update(loaded, (each) => [...each, [...session.extensions, ...session.skills]])
      yield* gate.await
    })
  })

  return { started, loaded, pi }
})

const tickWith = (home: Home["Service"], pi: Pi["Service"], running: FiberMap.FiberMap<string>) =>
  Daemon.tick(running).pipe(Effect.provideService(Home, home), Effect.provideService(Pi, pi))

describe("Daemon.tick", () => {
  it.effect("runs a job once its interval has passed since it was first seen", () =>
    Effect.gen(function*() {
      const home = yield* homeWith(hourly)
      const { started, pi } = yield* recordingPi(yield* Latch.make(true))
      const running = yield* FiberMap.make<string>()

      yield* tickWith(home, pi, running)
      yield* FiberMap.awaitEmpty(running)
      expect(yield* Ref.get(started)).toEqual([])

      yield* TestClock.adjust("60 minutes")
      yield* tickWith(home, pi, running)
      yield* FiberMap.awaitEmpty(running)
      expect(yield* Ref.get(started)).toEqual(["hourly"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("remembers a run across restarts", () =>
    Effect.gen(function*() {
      const home = yield* homeWith(hourly)
      const { started, pi } = yield* recordingPi(yield* Latch.make(true))

      yield* tickWith(home, pi, yield* FiberMap.make<string>())
      yield* TestClock.adjust("60 minutes")
      yield* tickWith(home, pi, yield* FiberMap.make<string>())
      yield* TestClock.adjust("1 minute")

      const restarted = yield* FiberMap.make<string>()

      yield* tickWith(home, pi, restarted)
      yield* FiberMap.awaitEmpty(restarted)
      expect(yield* Ref.get(started)).toEqual(["hourly"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("doesn't start a job again while its last run is still going", () =>
    Effect.gen(function*() {
      const home = yield* homeWith(hourly)
      const gate = yield* Latch.make(false)
      const { started, pi } = yield* recordingPi(gate)
      const running = yield* FiberMap.make<string>()

      yield* tickWith(home, pi, running)
      yield* TestClock.adjust("60 minutes")
      yield* tickWith(home, pi, running)
      yield* Effect.yieldNow
      yield* TestClock.adjust("60 minutes")
      yield* tickWith(home, pi, running)
      yield* gate.open
      yield* FiberMap.awaitEmpty(running)

      expect(yield* Ref.get(started)).toEqual(["hourly"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("skips a job file it can't read and runs the rest", () =>
    Effect.gen(function*() {
      const home = yield* homeWith({ ...hourly, "broken.md": "---\nevery: 60\ncron: \"0 3 * * *\"\n---\nGo.\n" })
      const { started, pi } = yield* recordingPi(yield* Latch.make(true))
      const running = yield* FiberMap.make<string>()

      yield* tickWith(home, pi, running)
      yield* TestClock.adjust("60 minutes")
      yield* tickWith(home, pi, running)
      yield* FiberMap.awaitEmpty(running)

      expect(yield* Ref.get(started)).toEqual(["hourly"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("runs a job with only its session's extensions and skills", () =>
    Effect.gen(function*() {
      const home = yield* homeWith(
        { "dream.md": "---\nevery: 60\nsession: dream\n---\nGo.\n" },
        JSON.stringify({ sessions: { dream: { extensions: ["memory.ts"], skills: ["ontology"] } } })
      )

      const { loaded, pi } = yield* recordingPi(yield* Latch.make(true))
      const running = yield* FiberMap.make<string>()

      yield* tickWith(home, pi, running)
      yield* TestClock.adjust("60 minutes")
      yield* tickWith(home, pi, running)
      yield* FiberMap.awaitEmpty(running)

      expect(yield* Ref.get(loaded)).toEqual([["memory.ts", "ontology"]])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("runs a cron job without a zone in the person's zone from eld.json", () =>
    Effect.gen(function*() {
      const home = yield* homeWith(
        {
          "brief.md": "---\ncron: \"0 7 * * *\"\n---\nGo.\n",
          "tokyo.md": "---\ncron: \"0 7 * * *\"\nzone: Asia/Tokyo\n---\nGo.\n"
        },
        JSON.stringify({ zone: "America/New_York" })
      )

      const all = yield* Daemon.runnable().pipe(Effect.provideService(Home, home))

      const zones = Object.fromEntries(all.map(({ job }) => [
        job.name,
        Trigger.Trigger.match(job.trigger, { Cron: ({ zone }) => zone, Every: () => "every" })
      ]))

      expect(zones).toEqual({ brief: "America/New_York", tokyo: "Asia/Tokyo" })
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("backs eld up when eld.json has a backup and one is due", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const remote = path.join(yield* fs.makeTempDirectoryScoped(), "remote.git")

      execFileSync("git", ["init", "-q", "--bare", remote])

      const home = yield* homeWith({}, JSON.stringify({ backup: { to: remote } }))
      const { pi } = yield* recordingPi(yield* Latch.make(true))
      const running = yield* FiberMap.make<string>()

      yield* tickWith(home, pi, running)
      yield* FiberMap.awaitEmpty(running)

      expect(execFileSync("git", ["-C", remote, "rev-list", "--count", "main"], { encoding: "utf8" }).trim()).toBe("1")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("skips a job whose session eld.json doesn't declare", () =>
    Effect.gen(function*() {
      const home = yield* homeWith({ ...hourly, "dream.md": "---\nevery: 60\nsession: dream\n---\nGo.\n" })
      const { started, pi } = yield* recordingPi(yield* Latch.make(true))
      const running = yield* FiberMap.make<string>()

      yield* tickWith(home, pi, running)
      yield* TestClock.adjust("60 minutes")
      yield* tickWith(home, pi, running)
      yield* FiberMap.awaitEmpty(running)

      expect(yield* Ref.get(started)).toEqual(["hourly"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("refuses an eld.json with a field it doesn't know", () =>
    Effect.gen(function*() {
      const home = yield* homeWith(hourly, JSON.stringify({ sesions: {} }))
      const { pi } = yield* recordingPi(yield* Latch.make(true))
      const error = yield* tickWith(home, pi, yield* FiberMap.make<string>()).pipe(Effect.flip)

      expect(error.message).toContain(home.settings)
      expect(error.message).toContain("sesions")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
