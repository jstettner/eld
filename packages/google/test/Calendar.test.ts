import { describe, expect, it } from "@effect/vitest"
import { Option } from "effect"
import * as Calendar from "../src/Calendar.ts"
import * as Wire from "../src/Wire.ts"

describe("Calendar.body", () => {
  it("sends only the fields given, a date as an all-day time, and free as transparent", () => {
    expect(Calendar.body({
      summary: Calendar.text("Dinner"),
      start: Calendar.at("2026-12-01"),
      end: Calendar.at("2026-12-01T21:00:00-05:00"),
      busy: Calendar.busy(false)
    })).toEqual({
      summary: "Dinner",
      start: { date: "2026-12-01" },
      end: { dateTime: "2026-12-01T21:00:00-05:00" },
      transparency: "transparent"
    })
  })
})

describe("Calendar.timed", () => {
  it("accepts a time only with its offset", () => {
    expect(Calendar.timed(Calendar.at("2026-12-01T09:00:00-05:00"))).toBe(true)
    expect(Calendar.timed(Calendar.at("2026-12-01T09:00:00Z"))).toBe(true)
    expect(Calendar.timed(Calendar.at("2026-12-01T09:00:00"))).toBe(false)
  })
})

describe("Calendar.answered", () => {
  const event = (attendees: ReadonlyArray<Wire.Attendee>): Wire.Event => ({ id: Wire.EventId.make("e"), attendees })

  it("changes only the calendar's own answer", () => {
    const answered = Calendar.answered(
      event([
        { email: Wire.Attendee.fields.email.make("bot@x.com"), self: Wire.Attendee.fields.self.make(true) },
        { email: Wire.Attendee.fields.email.make("jack@x.com"), responseStatus: Wire.Response.make("accepted") }
      ]),
      "declined"
    )

    expect(Option.map(answered, (all) => all.map((each) => each.responseStatus))).toEqual(
      Option.some(["declined", "accepted"])
    )
  })

  it("has nothing to answer when the calendar isn't invited", () => {
    expect(Calendar.answered(event([{ email: Wire.Attendee.fields.email.make("jack@x.com") }]), "accepted")).toEqual(
      Option.none()
    )
  })
})
