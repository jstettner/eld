import { describe, expect, it } from "@effect/vitest"
import { Result } from "effect"
import { Job, State, Time } from "eld"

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
