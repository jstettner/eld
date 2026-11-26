import { describe, expect, it } from "@effect/vitest"
import { Result } from "effect"
import { Job, State, Time } from "eld"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"

const minutes = (n: number): Time.EpochMillis => Time.EpochMillis.make(n * 60_000)

const job = (name: string, every: number, session?: string): Job.Job =>
  Result.getOrThrow(
    Job.fromFile(`${name}.md`, session === undefined ? { every } : { every, session }, `Run ${name}.`)
  )

const names = (jobs: ReadonlyArray<Job.Job>): ReadonlyArray<string> => jobs.map((each) => each.name)

describe("State", () => {
  it("counts a new job from when it was first seen, so it doesn't run at once", () => {
    const hourly = job("hourly", 60)
    const state = State.seen(State.empty, [hourly], minutes(10))

    expect(names(State.due(state, [hourly], new Set(), minutes(10)))).toEqual([])
    expect(names(State.due(state, [hourly], new Set(), minutes(70)))).toEqual(["hourly"])
  })

  it("keeps when a known job last ran", () => {
    const hourly = job("hourly", 60)
    const state = State.seen(State.ran(State.empty, [hourly], minutes(0)), [hourly], minutes(50))

    expect(names(State.due(state, [hourly], new Set(), minutes(60)))).toEqual(["hourly"])
  })

  it("waits a full interval after a run", () => {
    const hourly = job("hourly", 60)
    const state = State.ran(State.seen(State.empty, [hourly], minutes(0)), [hourly], minutes(65))

    expect(names(State.due(state, [hourly], new Set(), minutes(100)))).toEqual([])
  })

  it("skips a job whose session is still busy", () => {
    const hourly = job("hourly", 60)
    const state = State.seen(State.empty, [hourly], minutes(0))

    expect(State.due(state, [hourly], new Set([Job.sessionKey(hourly)]), minutes(60))).toEqual([])
  })

  it("starts one job per session at a time", () => {
    const first = job("first", 30, "inbox")
    const second = job("second", 30, "inbox")
    const alone = job("alone", 30)
    const state = State.seen(State.empty, [first, second, alone], minutes(0))

    expect(names(State.due(state, [first, second, alone], new Set(), minutes(30)))).toEqual(["first", "alone"])
  })
})

const wakes = (name: string, on: ReadonlyArray<string>): Job.Job =>
  Result.getOrThrow(Job.fromFile(`${name}.md`, { on }, `Wake ${name}.`))

const signal = (id: string, kind: string, at: number): Signal.Signal => ({
  id: Signal.Id.make(`${at}-${id}`),
  kind: Kind.Kind.make(kind),
  at: minutes(at)
})

const ids = (signals: ReadonlyArray<Signal.Signal>): ReadonlyArray<string> => signals.map((each) => each.id)

describe("State.deliver", () => {
  const proactive = wakes("proactive", ["ontology/remind", "mail/arrived"])
  const tidy = wakes("tidy", ["mail/arrived"])
  const hourly = job("hourly", 60)
  const jobs = [proactive, tidy, hourly]
  const fresh = State.seen(State.empty, jobs, minutes(0))

  it("hands a signal to every job that wants its kind", () => {
    const arrived = signal("a", "mail/arrived", 1)
    const { state, handled } = State.deliver(fresh, jobs, [arrived], minutes(1))

    expect(ids(State.waiting(state, proactive))).toEqual([arrived.id])
    expect(ids(State.waiting(state, tidy))).toEqual([arrived.id])
    expect(State.waiting(state, hourly)).toEqual([])
    expect(ids(handled)).toEqual([arrived.id])
  })

  it("hands a signal only to the jobs that want its kind", () => {
    const remind = signal("a", "ontology/remind", 1)
    const { state } = State.deliver(fresh, jobs, [remind], minutes(1))

    expect(ids(State.waiting(state, proactive))).toEqual([remind.id])
    expect(State.waiting(state, tidy)).toEqual([])
  })

  it("holds a timer until it's due", () => {
    const later = signal("a", "ontology/remind", 30)
    const early = State.deliver(fresh, jobs, [later], minutes(10))

    expect(early.handled).toEqual([])
    expect(State.waiting(early.state, proactive)).toEqual([])
    expect(ids(State.waiting(State.deliver(fresh, jobs, [later], minutes(30)).state, proactive))).toEqual([later.id])
  })

  it("drops a due signal no job wants", () => {
    const unwanted = signal("a", "calendar/moved", 1)
    const { handled, dropped } = State.deliver(fresh, jobs, [unwanted], minutes(1))

    expect(ids(handled)).toEqual([unwanted.id])
    expect(ids(dropped)).toEqual([unwanted.id])
  })

  it("doesn't hand the same signal over twice", () => {
    const arrived = signal("a", "mail/arrived", 1)
    const once = State.deliver(fresh, jobs, [arrived], minutes(1)).state

    expect(State.waiting(State.deliver(once, jobs, [arrived], minutes(2)).state, tidy)).toHaveLength(1)
  })
})

describe("State.plan for a job that wakes on signals", () => {
  const tidy = wakes("tidy", ["mail/arrived"])
  const arrived = signal("a", "mail/arrived", 1)
  const woken = State.deliver(State.seen(State.empty, [tidy], minutes(0)), [tidy], [arrived], minutes(1)).state

  it("is idle with nothing waiting and due with something waiting", () => {
    expect(State.plan(State.seen(State.empty, [tidy], minutes(0)), tidy, minutes(1))._tag).toBe("Idle")
    expect(names(State.due(woken, [tidy], new Set(), minutes(1)))).toEqual(["tidy"])
  })

  it("lets go of what a run took when it succeeds, keeping what arrived meanwhile", () => {
    const meanwhile = signal("b", "mail/arrived", 2)
    const both = State.deliver(woken, [tidy], [meanwhile], minutes(2)).state

    const settled = State.settle(both, [State.Outcome.cases.Succeeded.make({ job: tidy.name, taken: [arrived] })])

    expect(ids(State.waiting(settled, tidy))).toEqual([meanwhile.id])
  })

  it("keeps what a failed run took and retries it no sooner than five minutes later", () => {
    const failed = State.settle(woken, [State.Outcome.cases.Failed.make({ job: tidy.name, at: minutes(3) })])

    expect(ids(State.waiting(failed, tidy))).toEqual([arrived.id])
    expect(State.due(failed, [tidy], new Set(), minutes(7))).toEqual([])
    expect(names(State.due(failed, [tidy], new Set(), minutes(8)))).toEqual(["tidy"])
  })

  it("keeps waiting signals when it runs", () => {
    expect(ids(State.waiting(State.ran(woken, [tidy], minutes(1)), tidy))).toEqual([arrived.id])
  })
})
