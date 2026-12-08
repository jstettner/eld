import { describe, expect, it } from "@effect/vitest"
import { DateTime, Option } from "effect"
import * as Calendar from "../src/Calendar/Calendar.ts"
import * as Wire from "../src/Wire.ts"

describe("Calendar.body", () => {
  it("sends only the fields given, clears the opposite time key for all-day vs timed, and maps free to transparent", () => {
    expect(Calendar.body({
      summary: Calendar.text("Dinner"),
      start: Calendar.at("2026-12-01"),
      end: Calendar.at("2026-12-01T21:00:00-05:00"),
      busy: Calendar.busy(false)
    })).toEqual({
      summary: "Dinner",
      start: { date: "2026-12-01", dateTime: null },
      end: { dateTime: "2026-12-01T21:00:00-05:00", date: null },
      transparency: "transparent"
    })
  })
})

describe("Calendar.isMoment", () => {
  it("accepts a valid date or offset timestamp, and refuses invalid dates or local timestamps", () => {
    expect(Calendar.isMoment(Calendar.at("2026-12-01"))).toBe(true)
    expect(Calendar.isMoment(Calendar.at("2026-12-01T09:00:00-05:00"))).toBe(true)
    expect(Calendar.isMoment(Calendar.at("2026-12-01T09:00:00Z"))).toBe(true)
    expect(Calendar.isMoment(Calendar.at("2026-12-01T09:00:00"))).toBe(false)
    expect(Calendar.isMoment(Calendar.at("tomorrow"))).toBe(false)
    expect(Calendar.isMoment(Calendar.at("2026-13-45"))).toBe(false)
    expect(Calendar.isMoment(Calendar.at("2026-02-30"))).toBe(false)
    expect(Calendar.isMoment(Calendar.at("fooZ"))).toBe(false)
    expect(Calendar.isMoment(Calendar.at("2026-12-01T99:00:00Z"))).toBe(false)
  })
})

const invitedEvent = (attendees: ReadonlyArray<Wire.Attendee>): Wire.Event => ({
  id: Wire.EventId.make("e"),
  attendees
})

describe("Calendar.answered", () => {
  it("changes only the calendar's own answer", () => {
    const answered = Calendar.answered(
      invitedEvent([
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
    expect(Calendar.answered(invitedEvent([{ email: Wire.Attendee.fields.email.make("jack@x.com") }]), "accepted"))
      .toEqual(Option.none())
  })
})

const newYork = DateTime.zoneMakeNamedUnsafe("America/New_York")

const personal = Wire.CalendarId.make("jack@x.com")

const work = Wire.CalendarId.make("jack@work.com")

const now = DateTime.makeUnsafe("2026-11-29T17:00:00Z")

const range = (from: Option.Option<string>, to: Option.Option<string>) =>
  Calendar.range(Option.map(from, Calendar.at), Option.map(to, Calendar.at), now, newYork)

describe("Calendar.range", () => {
  it("covers a date given as the start from its midnight in the zone, on either side of daylight saving", () => {
    expect(range(Option.some("2026-11-30"), Option.some("2026-11-30T12:00:00-05:00"))).toEqual(
      Option.some({ start: "2026-11-30T00:00:00.000-05:00", end: "2026-11-30T12:00:00-05:00" })
    )
    expect(range(Option.some("2026-07-04"), Option.some("2026-07-05T09:00:00+01:00"))).toEqual(
      Option.some({ start: "2026-07-04T00:00:00.000-04:00", end: "2026-07-05T09:00:00+01:00" })
    )
  })

  it("covers a date given as the end until the next midnight, across a change of daylight saving", () => {
    expect(range(Option.some("2026-11-30"), Option.some("2026-12-06"))).toEqual(
      Option.some({ start: "2026-11-30T00:00:00.000-05:00", end: "2026-12-07T00:00:00.000-05:00" })
    )
    expect(range(Option.some("2026-03-08"), Option.some("2026-03-08"))).toEqual(
      Option.some({ start: "2026-03-08T00:00:00.000-05:00", end: "2026-03-09T00:00:00.000-04:00" })
    )
  })

  it("runs from now for a week when given nothing", () => {
    expect(range(Option.none(), Option.none())).toEqual(
      Option.some({ start: "2026-11-29T17:00:00.000Z", end: "2026-12-06T17:00:00.000Z" })
    )
  })

  it("ends a week after a given start", () => {
    expect(range(Option.some("2026-11-30"), Option.none())).toEqual(
      Option.some({ start: "2026-11-30T00:00:00.000-05:00", end: "2026-12-07T05:00:00.000Z" })
    )
  })

  it("has no range when a date doesn't exist", () => {
    expect(range(Option.some("2026-11-30"), Option.some("2026-13-45"))).toEqual(Option.none())
  })
})

const when = (start: Wire.When, end: Wire.When) =>
  Calendar.summary({ id: Wire.EventId.make("e"), start, end }, personal, newYork).when

const at = (value: string): Wire.When => ({ dateTime: Wire.Instant.make(value) })

const on = (value: string): Wire.When => ({ date: Wire.Day.make(value) })

describe("Calendar.summary", () => {
  it("says a timed event's weekday and times in the zone, whatever offset Google sent", () => {
    expect(when(at("2026-12-06T16:00:00-08:00"), at("2026-12-06T16:45:00-08:00"))).toBe(
      "Sun, Dec 6, 7:00 PM to 7:45 PM"
    )
  })

  it("names both days when an event runs past midnight", () => {
    expect(when(at("2026-12-04T22:00:00-05:00"), at("2026-12-05T02:00:00-05:00"))).toBe(
      "Fri, Dec 4, 10:00 PM to Sat, Dec 5, 2:00 AM"
    )
  })

  it("says an all-day event's days, without the day after Google ends it on", () => {
    expect(when(on("2026-12-06"), on("2026-12-07"))).toBe("Sun, Dec 6, all day")
    expect(when(on("2026-12-04"), on("2026-12-07"))).toBe("Fri, Dec 4 to Sun, Dec 6, all day")
  })

  it("carries created and updated times in the zone when Google sends them", () => {
    const detailed = Calendar.summary(
      {
        id: Wire.EventId.make("e"),
        created: Wire.Instant.make("2026-12-07T19:41:32.000Z"),
        updated: Wire.Instant.make("2026-12-07T19:41:58.000Z")
      },
      personal,
      newYork
    )

    expect(detailed.created).toBe("2026-12-07T14:41:32.000-05:00")
    expect(detailed.updated).toBe("2026-12-07T14:41:58.000-05:00")
  })

  it("omits missing fields when the event has no times or optional details", () => {
    const empty = Calendar.summary({ id: Wire.EventId.make("e") }, personal, newYork)

    expect(empty.when).toBeUndefined()
    expect(empty.start).toBeUndefined()
    expect(empty.end).toBeUndefined()
    expect(empty.created).toBeUndefined()
    expect(empty.updated).toBeUndefined()
    expect(empty.status).toBeUndefined()
    expect(empty.location).toBeUndefined()
    expect(empty.organizer).toBeUndefined()
    expect(empty.link).toBeUndefined()
  })
})

const timedEvent = (id: string, start: Wire.When): Wire.Event => ({ id: Wire.EventId.make(id), start, end: start })

describe("Calendar.merged", () => {
  it("lists every calendar's events in time order, each saying its calendar", () => {
    const listed = Calendar.merged([
      { calendar: personal, events: [timedEvent("show", at("2026-12-05T18:30:00-05:00"))] },
      {
        calendar: work,
        events: [timedEvent("standup", at("2026-12-04T09:45:00-05:00")), timedEvent("offsite", on("2026-12-05"))]
      }
    ], newYork)

    expect(listed.map((each) => [each.id, each.calendar])).toEqual([
      ["standup", work],
      ["offsite", work],
      ["show", personal]
    ])
  })
})

describe("Calendar.readable", () => {
  it("keeps the calendars whose events it can read, not those it sees only as busy", () => {
    expect(Calendar.readable([
      { id: personal, accessRole: Wire.AccessRole.make("reader") },
      { id: work, accessRole: Wire.AccessRole.make("freeBusyReader") },
      { id: Wire.CalendarId.make("bot@x.com"), accessRole: Wire.AccessRole.make("owner") }
    ])).toEqual([personal, "bot@x.com"])
  })
})
