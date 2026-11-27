import { describe, expect, it } from "@effect/vitest"
import { Option } from "effect"
import { Time } from "eld"
import * as Timers from "../src/Timers.ts"
import * as Wire from "../src/Wire.ts"

const at = (iso: string) => Time.EpochMillis.make(Date.parse(iso))

const event = (id: string, start: string, end: string, more: Partial<Wire.Event> = {}): Wire.Event => ({
  id: Wire.EventId.make(id),
  start: { dateTime: Wire.Instant.make(start) },
  end: { dateTime: Wire.Instant.make(end) },
  ...more
})

const on = (calendar: string, each: Wire.Event) => ({ calendar: Wire.CalendarId.make(calendar), event: each })

const keys = (timers: ReadonlyArray<{ readonly key: string; readonly at: number }>) =>
  timers.map(({ key, at: due }) => `${key} @ ${new Date(due).toISOString()}`)

describe("Timers.timers", () => {
  const now = at("2026-12-01T08:00:00Z")

  it("prepares four hours before a timed event and marks its end", () => {
    expect(keys(Timers.timers([on("primary", event("e1", "2026-12-01T15:00:00Z", "2026-12-01T16:00:00Z"))], now)))
      .toEqual(["e1 upcoming @ 2026-12-01T11:00:00.000Z", "e1 ended @ 2026-12-01T16:00:00.000Z"])
  })

  it("keeps only the end of an event already under way", () => {
    expect(keys(Timers.timers([on("primary", event("e1", "2026-12-01T07:30:00Z", "2026-12-01T09:00:00Z"))], now)))
      .toEqual(["e1 ended @ 2026-12-01T09:00:00.000Z"])
  })

  it("skips all-day, cancelled and declined events, and working locations", () => {
    const declined = event("d", "2026-12-01T15:00:00Z", "2026-12-01T16:00:00Z", {
      attendees: [{ self: Wire.Attendee.fields.self.make(true), responseStatus: Wire.Response.make("declined") }]
    })

    expect(Timers.timers([
      on("primary", { id: Wire.EventId.make("a"), start: { date: Wire.Day.make("2026-12-01") } }),
      on(
        "primary",
        event("c", "2026-12-01T15:00:00Z", "2026-12-01T16:00:00Z", { status: Wire.EventStatus.make("cancelled") })
      ),
      on("primary", declined),
      on(
        "primary",
        event("w", "2026-12-01T15:00:00Z", "2026-12-01T16:00:00Z", {
          eventType: Wire.EventType.make("workingLocation")
        })
      )
    ], now)).toEqual([])
  })

  it("keeps one pair of timers for an event that's on two calendars", () => {
    const shared = event("e1", "2026-12-01T15:00:00Z", "2026-12-01T16:00:00Z")

    expect(Timers.timers([on("primary", shared), on("jack@x.com", shared)], now)).toHaveLength(2)
  })
})

describe("Timers.plan", () => {
  const now = at("2026-12-01T08:00:00Z")
  const wanted = Timers.timers([on("primary", event("e1", "2026-12-01T15:00:00Z", "2026-12-01T16:00:00Z"))], now)
  const first = Timers.plan(Option.some({}), wanted, now)

  it("sets each timer once", () => {
    expect(first.emit).toHaveLength(2)
    expect(Timers.plan(Option.some(first.emitted), wanted, now).emit).toEqual([])
  })

  it("moves the timers of a moved event", () => {
    const moved = Timers.timers([on("primary", event("e1", "2026-12-01T17:00:00Z", "2026-12-01T18:00:00Z"))], now)

    expect(keys(Timers.plan(Option.some(first.emitted), moved, now).emit)).toEqual([
      "e1 upcoming @ 2026-12-01T13:00:00.000Z",
      "e1 ended @ 2026-12-01T18:00:00.000Z"
    ])
  })

  it("cancels the timers of an event that's gone", () => {
    expect(Timers.plan(Option.some(first.emitted), [], now).cancel.map(({ key }) => key)).toEqual([
      "e1 upcoming",
      "e1 ended"
    ])
  })

  it("on its first run, leaves preparation windows already open alone", () => {
    const soon = Timers.timers([on("primary", event("e2", "2026-12-01T09:00:00Z", "2026-12-01T10:00:00Z"))], now)

    expect(keys(Timers.plan(Option.none(), soon, now).emit)).toEqual(["e2 ended @ 2026-12-01T10:00:00.000Z"])
  })

  it("prepares at once for an event added inside its window", () => {
    const soon = Timers.timers([on("primary", event("e2", "2026-12-01T09:00:00Z", "2026-12-01T10:00:00Z"))], now)

    expect(keys(Timers.plan(Option.some(first.emitted), soon, now).emit)).toContain(
      "e2 upcoming @ 2026-12-01T05:00:00.000Z"
    )
  })
})
