import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Clock, Effect, Fiber, FiberMap, FileSystem, Latch, Layer, Path, Ref } from "effect"
import { FetchHttpClient } from "effect/http"
import { TestClock } from "effect/testing"
import { Job, Thread, Time, Trigger } from "eld"
import * as Daemon from "eld/Daemon"
import * as Decision from "eld/Decision/Decision"
import * as DecisionFiles from "eld/Decision/DecisionFiles"
import * as Environment from "eld/Environment/Environment"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import { Pi } from "eld/Pi"
import * as Relay from "eld/Relay"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"
import * as SignalFiles from "eld/Signal/SignalFiles"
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
    signals: Directory.make(path.join(root, "signals")),
    calibration: Directory.make(path.join(root, "calibration")),
    sessions: Directory.make(path.join(root, "sessions")),
    runs: Directory.make(path.join(root, "runs")),
    socket: File.make(path.join(root, "eld.sock")),
    cwd: Directory.make(root)
  })
})

const hourly = { "hourly.md": "---\nevery: 60\n---\nGo.\n" }

const recordingPi = Effect.fn(function*(gate: Latch.Latch) {
  const started = yield* Ref.make<ReadonlyArray<string>>([])
  const prompts = yield* Ref.make<ReadonlyArray<string>>([])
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
    compact: Effect.fn("Pi.compact")(function*() {
      return yield* Effect.die("no chats in these tests")
    }),
    steer: Effect.fn("Pi.steer")(function*() {
      return yield* Effect.succeed(Thread.Steered.make(false))
    }),
    run: Effect.fn("Pi.run")(function*(job, session) {
      yield* Ref.update(started, (names) => [...names, job.name])
      yield* Ref.update(prompts, (each) => [...each, job.prompt])
      yield* Ref.update(loaded, (each) => [...each, [...session.extensions, ...session.skills]])
      yield* gate.await
    })
  })

  return { started, prompts, loaded, pi }
})

const tickWith = (home: Home["Service"], pi: Pi["Service"], runs: Daemon.Runs) =>
  Daemon.tick(runs).pipe(Effect.provideService(Home, home), Effect.provideService(Pi, pi))

const held = (home: Home["Service"], subject: Signal.Subject) =>
  Effect.gen(function*() {
    yield* TestClock.adjust("1 second")
    yield* DecisionFiles.append([
      Decision.Entry.cases.Decided.make({
        subject,
        at: Time.EpochMillis.make(yield* Clock.currentTimeMillis),
        disposition: Decision.Disposition.cases.Held.make({}),
        by: Environment.Run.cases.Job.make({ job: Job.Name.make("triage") })
      })
    ]).pipe(Effect.provideService(Home, home), Effect.provide(NodeServices.layer), Effect.orDie)
  })

describe("Daemon.tick", () => {
  it.effect("runs a job once its interval has passed since it was first seen", () =>
    Effect.gen(function*() {
      const home = yield* homeWith(hourly)
      const { started, pi } = yield* recordingPi(yield* Latch.make(true))
      const runs = yield* Daemon.runs

      yield* tickWith(home, pi, runs)
      yield* FiberMap.awaitEmpty(runs.running)
      expect(yield* Ref.get(started)).toEqual([])

      yield* TestClock.adjust("60 minutes")
      yield* tickWith(home, pi, runs)
      yield* FiberMap.awaitEmpty(runs.running)
      expect(yield* Ref.get(started)).toEqual(["hourly"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("wakes a job on the signals it wants, and keeps those that arrive mid-run for the next run", () =>
    Effect.gen(function*() {
      const home = yield* homeWith({ "tidy.md": "---\non: [tasks/due]\n---\nTidy.\n" })
      const gate = yield* Latch.make(false)
      const { prompts, pi } = yield* recordingPi(gate)
      const runs = yield* Daemon.runs

      const due = (n: number) =>
        SignalFiles.emit({ kind: Kind.Kind.make("tasks/due"), at: Time.EpochMillis.make(0), data: { n } }).pipe(
          Effect.provideService(Home, home)
        )

      yield* tickWith(home, pi, runs)
      yield* due(1)
      yield* tickWith(home, pi, runs)
      yield* Effect.yieldNow
      yield* due(2)
      yield* tickWith(home, pi, runs)
      yield* gate.open
      yield* FiberMap.awaitEmpty(runs.running)
      yield* tickWith(home, pi, runs)
      yield* FiberMap.awaitEmpty(runs.running)
      yield* tickWith(home, pi, runs)
      yield* FiberMap.awaitEmpty(runs.running)

      const each = yield* Ref.get(prompts)

      expect(each).toHaveLength(2)
      expect(each[0]).toContain(`{"n":1}`)
      expect(each[0]).not.toContain(`{"n":2}`)
      expect(each[1]).toContain(`{"n":2}`)
      expect(each[1]).not.toContain(`{"n":1}`)
      expect(yield* SignalFiles.all().pipe(Effect.provideService(Home, home))).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("doesn't run a finished run's signals again after a restart", () =>
    Effect.gen(function*() {
      const home = yield* homeWith({ "tidy.md": "---\non: [tasks/due]\n---\nTidy.\n" })
      const { started, pi } = yield* recordingPi(yield* Latch.make(true))
      const runs = yield* Daemon.runs

      yield* tickWith(home, pi, runs)
      yield* SignalFiles.emit({ kind: Kind.Kind.make("tasks/due"), at: Time.EpochMillis.make(0) }).pipe(
        Effect.provideService(Home, home)
      )
      yield* tickWith(home, pi, runs)
      yield* FiberMap.awaitEmpty(runs.running)

      const restarted = yield* Daemon.runs

      yield* tickWith(home, pi, restarted)
      yield* FiberMap.awaitEmpty(restarted.running)
      expect(yield* Ref.get(started)).toEqual(["tidy"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("records a subject's arrival, and that a run which decided nothing about it said nothing", () =>
    Effect.gen(function*() {
      const home = yield* homeWith({ "tidy.md": "---\non: [tasks/due]\n---\nTidy.\n" })
      const { prompts, pi } = yield* recordingPi(yield* Latch.make(true))
      const runs = yield* Daemon.runs
      const subject = Signal.Subject.make("vault:tasks/a.md")

      yield* tickWith(home, pi, runs)
      yield* SignalFiles.emit({ kind: Kind.Kind.make("tasks/due"), at: Time.EpochMillis.make(0), subject }).pipe(
        Effect.provideService(Home, home)
      )
      yield* tickWith(home, pi, runs)
      yield* FiberMap.awaitEmpty(runs.running)

      const entries = yield* DecisionFiles.all().pipe(Effect.provideService(Home, home))

      expect(entries.map((entry) => [entry._tag, entry.subject])).toEqual([["Arrived", subject], [
        "Decided",
        subject
      ]])
      expect(entries.filter(Decision.Entry.guards.Decided).map((entry) => entry.disposition._tag)).toEqual(["Silent"])
      expect((yield* Ref.get(prompts))[0]).toContain("about vault:tasks/a.md (no decision yet)")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("doesn't wake a job for a signal whose subject was decided after it arrived, and leaves that decision", () =>
    Effect.gen(function*() {
      const home = yield* homeWith({ "tidy.md": "---\non: [tasks/due]\n---\nTidy.\n" })
      const { started, pi } = yield* recordingPi(yield* Latch.make(true))
      const runs = yield* Daemon.runs
      const subject = Signal.Subject.make("vault:tasks/a.md")

      yield* tickWith(home, pi, runs)
      yield* SignalFiles.emit({ kind: Kind.Kind.make("tasks/due"), at: Time.EpochMillis.make(0), subject }).pipe(
        Effect.provideService(Home, home)
      )
      yield* held(home, subject)
      yield* tickWith(home, pi, runs)
      yield* FiberMap.awaitEmpty(runs.running)
      yield* tickWith(home, pi, runs)
      yield* FiberMap.awaitEmpty(runs.running)

      const entries = yield* DecisionFiles.all().pipe(Effect.provideService(Home, home))

      expect(yield* Ref.get(started)).toEqual([])
      expect(entries.filter(Decision.Entry.guards.Decided).map((entry) => entry.disposition._tag)).toEqual(["Held"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("gives a run only the subjects still undecided, and says nothing only for those", () =>
    Effect.gen(function*() {
      const home = yield* homeWith({ "tidy.md": "---\non: [tasks/due]\n---\nTidy.\n" })
      const { prompts, pi } = yield* recordingPi(yield* Latch.make(true))
      const runs = yield* Daemon.runs
      const decided = Signal.Subject.make("vault:tasks/a.md")
      const open = Signal.Subject.make("vault:tasks/b.md")

      yield* tickWith(home, pi, runs)
      yield* Effect.forEach(
        [decided, open],
        (subject) =>
          SignalFiles.emit({ kind: Kind.Kind.make("tasks/due"), at: Time.EpochMillis.make(0), subject }).pipe(
            Effect.provideService(Home, home)
          )
      )
      yield* held(home, decided)
      yield* tickWith(home, pi, runs)
      yield* FiberMap.awaitEmpty(runs.running)

      const entries = yield* DecisionFiles.all().pipe(Effect.provideService(Home, home))

      const last = (subject: Signal.Subject) =>
        entries.filter(Decision.Entry.guards.Decided).filter((entry) => entry.subject === subject).at(-1)?.disposition
          ._tag

      expect((yield* Ref.get(prompts))[0]).toContain("about vault:tasks/b.md")
      expect((yield* Ref.get(prompts))[0]).not.toContain("vault:tasks/a.md")
      expect([last(decided), last(open)]).toEqual(["Held", "Silent"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("leaves a subject the run decided about as it decided", () =>
    Effect.gen(function*() {
      const home = yield* homeWith({ "tidy.md": "---\non: [tasks/due]\n---\nTidy.\n" })
      const subject = Signal.Subject.make("vault:tasks/a.md")
      const { pi } = yield* recordingPi(yield* Latch.make(true))

      const deciding = Pi.of({
        ...pi,
        run: Effect.fn("Pi.run")(function*(job, session, zone) {
          yield* pi.run(job, session, zone)

          const at = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

          yield* DecisionFiles.append([
            Decision.Entry.cases.Decided.make({
              subject,
              at,
              disposition: Decision.Disposition.cases.Told.make({}),
              by: Environment.Run.cases.Job.make({ job: job.name })
            })
          ]).pipe(Effect.provideService(Home, home), Effect.provide(NodeServices.layer), Effect.orDie)
        })
      })

      const runs = yield* Daemon.runs

      yield* tickWith(home, deciding, runs)
      yield* SignalFiles.emit({ kind: Kind.Kind.make("tasks/due"), at: Time.EpochMillis.make(0), subject }).pipe(
        Effect.provideService(Home, home)
      )
      yield* tickWith(home, deciding, runs)
      yield* FiberMap.awaitEmpty(runs.running)

      const entries = yield* DecisionFiles.all().pipe(Effect.provideService(Home, home))

      expect(entries.filter(Decision.Entry.guards.Decided).map((entry) => entry.disposition._tag)).toEqual(["Told"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("remembers a run across restarts", () =>
    Effect.gen(function*() {
      const home = yield* homeWith(hourly)
      const { started, pi } = yield* recordingPi(yield* Latch.make(true))
      const before = yield* Daemon.runs

      yield* tickWith(home, pi, before)
      yield* TestClock.adjust("60 minutes")
      yield* tickWith(home, pi, before)
      yield* FiberMap.awaitEmpty(before.running)
      yield* TestClock.adjust("1 minute")

      const restarted = yield* Daemon.runs

      yield* tickWith(home, pi, restarted)
      yield* FiberMap.awaitEmpty(restarted.running)
      expect(yield* Ref.get(started)).toEqual(["hourly"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("doesn't start a job again while its last run is still going", () =>
    Effect.gen(function*() {
      const home = yield* homeWith(hourly)
      const gate = yield* Latch.make(false)
      const { started, pi } = yield* recordingPi(gate)
      const runs = yield* Daemon.runs

      yield* tickWith(home, pi, runs)
      yield* TestClock.adjust("60 minutes")
      yield* tickWith(home, pi, runs)
      yield* Effect.yieldNow
      yield* TestClock.adjust("60 minutes")
      yield* tickWith(home, pi, runs)
      yield* gate.open
      yield* FiberMap.awaitEmpty(runs.running)

      expect(yield* Ref.get(started)).toEqual(["hourly"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("skips a job file it can't read and runs the rest", () =>
    Effect.gen(function*() {
      const home = yield* homeWith({ ...hourly, "broken.md": "---\nevery: 60\ncron: \"0 3 * * *\"\n---\nGo.\n" })
      const { started, pi } = yield* recordingPi(yield* Latch.make(true))
      const runs = yield* Daemon.runs

      yield* tickWith(home, pi, runs)
      yield* TestClock.adjust("60 minutes")
      yield* tickWith(home, pi, runs)
      yield* FiberMap.awaitEmpty(runs.running)

      expect(yield* Ref.get(started)).toEqual(["hourly"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("runs a job with only its session's extensions and skills", () =>
    Effect.gen(function*() {
      const home = yield* homeWith(
        { "dream.md": "---\nevery: 60\nsession: dream\n---\nGo.\n" },
        JSON.stringify({ sessions: { dream: { extensions: ["memory.ts"], skills: ["ontology"] } } })
      )

      const { loaded, pi } = yield* recordingPi(yield* Latch.make(true))
      const runs = yield* Daemon.runs

      yield* tickWith(home, pi, runs)
      yield* TestClock.adjust("60 minutes")
      yield* tickWith(home, pi, runs)
      yield* FiberMap.awaitEmpty(runs.running)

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
        Trigger.Trigger.match(job.trigger, { Cron: ({ zone }) => zone, Every: () => "every", Signals: () => "signals" })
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
      const runs = yield* Daemon.runs

      yield* tickWith(home, pi, runs)
      yield* FiberMap.awaitEmpty(runs.running)

      expect(execFileSync("git", ["-C", remote, "rev-list", "--count", "main"], { encoding: "utf8" }).trim()).toBe("1")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("skips a job whose session eld.json doesn't declare", () =>
    Effect.gen(function*() {
      const home = yield* homeWith({ ...hourly, "dream.md": "---\nevery: 60\nsession: dream\n---\nGo.\n" })
      const { started, pi } = yield* recordingPi(yield* Latch.make(true))
      const runs = yield* Daemon.runs

      yield* tickWith(home, pi, runs)
      yield* TestClock.adjust("60 minutes")
      yield* tickWith(home, pi, runs)
      yield* FiberMap.awaitEmpty(runs.running)

      expect(yield* Ref.get(started)).toEqual(["hourly"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("refuses an eld.json with a field it doesn't know", () =>
    Effect.gen(function*() {
      const home = yield* homeWith(hourly, JSON.stringify({ sesions: {} }))
      const { pi } = yield* recordingPi(yield* Latch.make(true))
      const error = yield* tickWith(home, pi, yield* Daemon.runs).pipe(Effect.flip)

      expect(error.message).toContain(home.settings)
      expect(error.message).toContain("sesions")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("attaches recent activity from non-group sessions to a fresh job prompt", () =>
    Effect.gen(function*() {
      const home = yield* homeWith({
        "proactive.md": "---\non: [tasks/due]\nsession: proactive\nfresh: true\n---\nCheck.\n"
      })

      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const now = Date.now()
      const at = new Date(now - 60_000).toISOString()

      yield* fs.writeFileString(
        home.settings,
        JSON.stringify({
          sessions: { main: {}, proactive: {}, imessage: {}, "imessage-group": {} },
          listeners: [{ module: "/tmp/ext.ts", session: "imessage", groupSession: "imessage-group", config: {} }]
        })
      )

      const writeTurn = (session: string, text: string) => {
        const target = path.join(home.sessions, session, "today.jsonl")

        return fs.makeDirectory(path.dirname(target), { recursive: true }).pipe(
          Effect.andThen(
            fs.writeFileString(
              target,
              `${JSON.stringify({ type: "message", timestamp: at, message: { role: "user", content: text } })}\n`
            )
          )
        )
      }

      yield* writeTurn("main", "booked devon offboarding 4 to 6pm")
      yield* writeTurn("imessage-group", "group secret")

      const { prompts, pi } = yield* recordingPi(yield* Latch.make(true))
      const runs = yield* Daemon.runs

      yield* tickWith(home, pi, runs)
      yield* SignalFiles.emit({
        kind: Kind.Kind.make("tasks/due"),
        at: Time.EpochMillis.make(now - 1000)
      }).pipe(Effect.provideService(Home, home))
      yield* tickWith(home, pi, runs)
      yield* FiberMap.awaitEmpty(runs.running)

      const sentPrompt = (yield* Ref.get(prompts))[0]

      expect(sentPrompt).toContain("## Recent activity in other sessions")
      expect(sentPrompt).toContain("booked devon offboarding 4 to 6pm")
      expect(sentPrompt).not.toContain("group secret")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})

describe("Daemon.start", () => {
  const liveServices = Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer)

  it.live("refuses to start a second daemon when one is already answering on the socket, and stops cleanly on restart", () =>
    Effect.gen(function*() {
      const home = yield* homeWith({})
      const { pi } = yield* recordingPi(yield* Latch.make(true))

      const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(Effect.provideService(Home, home), Effect.provideService(Pi, pi))

      const running = yield* Effect.forkChild(provide(Daemon.start))

      yield* Effect.retry(Relay.status().pipe(Effect.provideService(Home, home)), { times: 20 })

      const duplicate = yield* provide(Daemon.start).pipe(Effect.flip)

      expect(duplicate._tag).toBe("RelayError")
      expect(duplicate.reason._tag).toBe("AlreadyRunning")

      const outcome = yield* Relay.restart("300 millis").pipe(Effect.provideService(Home, home))

      yield* Fiber.await(running)

      expect(outcome._tag).toBe("Stopped")
    }).pipe(Effect.scoped, Effect.provide(liveServices)))
})
