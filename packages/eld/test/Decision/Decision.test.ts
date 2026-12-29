import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { DateTime, Effect, Option } from "effect"
import { TestClock } from "effect/testing"
import { Job, Time } from "eld"
import * as Decision from "eld/Decision/Decision"
import * as DecisionFiles from "eld/Decision/DecisionFiles"
import * as Environment from "eld/Environment/Environment"
import { Home } from "eld/Home"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"
import * as SignalFiles from "eld/Signal/SignalFiles"
import { account } from "../account.ts"

const days = (n: number): Time.EpochMillis => Time.EpochMillis.make(n * 24 * 60 * 60_000)

const minutes = (n: number): Time.EpochMillis => Time.EpochMillis.make(n * 60_000)

const mail = Signal.Subject.make("gmail:me@example.com/1")

const task = Signal.Subject.make("vault:tasks/a.md")

const by = Environment.Run.cases.Job.make({ job: Job.Name.make("proactive") })

const decided = (subject: Signal.Subject, at: Time.EpochMillis, disposition: Decision.Disposition) =>
  Decision.Entry.cases.Decided.make({ subject, at, disposition, by })

const told = Decision.Disposition.cases.Told.make({})

const silent = Decision.Disposition.cases.Silent.make({})

const held = Decision.Disposition.cases.Held.make({})

const signal = (id: string, at: Time.EpochMillis, subject?: Signal.Subject): Signal.Signal => ({
  id: Signal.Id.make(`${at}-${id}`),
  kind: Kind.Kind.make("google/mail"),
  at,
  subject
})

describe("Decision.latest", () => {
  it("is the decision made last, whatever order the record holds them in", () => {
    const entries = [decided(mail, minutes(5), told), decided(mail, minutes(1), silent)]

    expect(Option.map(Decision.latest(entries, mail), (each) => each.disposition)).toEqual(Option.some(told))
  })

  it("is nothing for a subject that has only arrived", () => {
    expect(Decision.latest(Decision.arrivals([signal("a", minutes(1), mail)]), mail)).toEqual(Option.none())
  })
})

describe("Decision.arrivals", () => {
  it("records only the signals that name a subject", () => {
    expect(Decision.arrivals([signal("a", minutes(1), mail), signal("b", minutes(2))])).toEqual([
      Decision.Entry.cases.Arrived.make({ subject: mail, at: minutes(1), kind: Kind.Kind.make("google/mail") })
    ])
  })
})

describe("Decision.held", () => {
  it("lists subjects whose last decision is held without a future until, and none that were decided again since", () => {
    const due = Signal.Subject.make("gcal:me/due")
    const later = Signal.Subject.make("gcal:me/later")

    const entries = [
      decided(mail, minutes(1), held),
      decided(task, minutes(1), held),
      decided(task, minutes(2), told),
      decided(due, minutes(1), Decision.Disposition.cases.Held.make({ until: minutes(10) })),
      decided(later, minutes(1), Decision.Disposition.cases.Held.make({ until: minutes(20) }))
    ]

    expect(Decision.held(entries, minutes(10)).map((each) => each.subject)).toEqual([mail, due])
    expect(Decision.held(entries, minutes(20)).map((each) => each.subject)).toEqual([mail, due, later])
  })
})

describe("Decision.describe", () => {
  it("formats decision and until timestamps in the person's time zone", () => {
    const newYork = DateTime.zoneMakeNamedUnsafe("America/New_York")
    const at = Time.EpochMillis.make(Date.parse("2026-12-11T15:01:00Z"))
    const until = Time.EpochMillis.make(Date.parse("2027-02-05T15:00:00Z"))
    const description = Decision.describe(decided(mail, at, Decision.Disposition.cases.Held.make({ until })), newYork)

    expect(description).toContain("Fri, Feb 5, 2027")
    expect(description).toContain("10:00 AM EST")
    expect(description).toContain("Fri, Dec 11, 2026")
    expect(description).toContain("10:01 AM EST")
    expect(description).not.toContain("2026-12-11T15:01")
  })
})

describe("Decision.Repeated", () => {
  it("formats the told time in the person's zone and scopes removal to the repeated subject while preserving other items", () => {
    const error = new Decision.Repeated({
      subject: mail,
      told: Time.EpochMillis.make(Date.parse("2026-12-11T15:01:00Z")),
      zone: Time.Zone.make("America/New_York")
    })

    expect(error.message).toContain("10:01 AM EST")
    expect(error.message).toContain(`remove only content about ${mail}`)
    expect(error.message).toContain("keeping all other items")
    expect(error.message).toContain("specific item's subject")
  })
})

describe("Decision.unrecorded", () => {
  it("names the subjects a run took and decided nothing about since it started", () => {
    const taken = [signal("a", minutes(1), mail), signal("b", minutes(1), task), signal("c", minutes(1))]
    const entries = [decided(mail, minutes(3), told), decided(task, minutes(0), told)]

    expect(Decision.unrecorded(taken, entries, minutes(2))).toEqual([task])
  })

  it("names a subject once however many of its signals the run took", () => {
    expect(Decision.unrecorded([signal("a", minutes(1), mail), signal("b", minutes(2), mail)], [], minutes(0)))
      .toEqual([mail])
  })
})

describe("Decision.repeat", () => {
  it("is the time they were told, when nothing about the subject has arrived since", () => {
    const entries = [
      ...Decision.arrivals([signal("a", minutes(1), mail)]),
      decided(mail, minutes(2), told)
    ]

    expect(Option.map(Decision.repeat(entries, mail), (each) => each.at)).toEqual(Option.some(minutes(2)))
  })

  it("is nothing once something about the subject arrives after they were told", () => {
    const entries = [decided(mail, minutes(2), told), ...Decision.arrivals([signal("b", minutes(3), mail)])]

    expect(Decision.repeat(entries, mail)).toEqual(Option.none())
  })

  it("is nothing when the last decision wasn't telling them", () => {
    expect(Decision.repeat([decided(mail, minutes(1), told), decided(mail, minutes(2), held)], mail)).toEqual(
      Option.none()
    )
    expect(Decision.repeat([], mail)).toEqual(Option.none())
  })
})

describe("Decision.timer", () => {
  it("sets a timer for a subject held until a time, and clears it for any other decision", () => {
    const until = Decision.Disposition.cases.Held.make({ until: minutes(30) })

    expect(Decision.timer(decided(mail, minutes(1), until))).toEqual(
      Decision.Timer.cases.Set.make({ subject: mail, at: minutes(30) })
    )
    expect(
      [told, held, silent, Decision.Disposition.cases.Asked.make({})].map((each) =>
        Decision.timer(decided(mail, minutes(1), each))._tag
      )
    ).toEqual(["Clear", "Clear", "Clear", "Clear"])
  })
})

describe("Decision.prune", () => {
  it("forgets a subject untouched for a month, unless it's held (with or without until)", () => {
    const parked = Signal.Subject.make("gmail:me@example.com/future")

    const entries = [
      decided(mail, days(0), told),
      decided(task, days(0), held),
      decided(parked, days(0), Decision.Disposition.cases.Held.make({ until: days(60) })),
      decided(Signal.Subject.make("gcal:me/2"), days(20), told)
    ]

    expect(Decision.prune(entries, days(40)).map((each) => each.subject)).toEqual([task, parked, "gcal:me/2"])
  })

  it("keeps a subject's whole history while anything about it is recent", () => {
    const entries = [decided(mail, days(0), told), decided(mail, days(35), silent)]

    expect(Decision.prune(entries, days(40))).toEqual(entries)
  })
})

describe("DecisionFiles", () => {
  it.effect("reads back what it appended, in order, across appends", () =>
    Effect.gen(function*() {
      const home = yield* account()
      const first = [decided(mail, minutes(1), told)]
      const second = Decision.arrivals([signal("a", minutes(2), task)])

      const read = yield* Effect.gen(function*() {
        yield* DecisionFiles.append(first)
        yield* DecisionFiles.append(second)

        return yield* DecisionFiles.all()
      }).pipe(Effect.provideService(Home, home))

      expect(read).toEqual([...first, ...second])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("reads an empty record when nothing has been decided", () =>
    Effect.gen(function*() {
      const home = yield* account()

      expect(yield* DecisionFiles.all().pipe(Effect.provideService(Home, home))).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("prunes the file on disk", () =>
    Effect.gen(function*() {
      const home = yield* account()
      const old = decided(mail, days(0), told)
      const recent = decided(task, days(39), told)

      const read = yield* Effect.gen(function*() {
        yield* DecisionFiles.append([old, recent])
        yield* TestClock.adjust("40 days")
        yield* DecisionFiles.prune()

        return yield* DecisionFiles.all()
      }).pipe(Effect.provideService(Home, home))

      expect(read).toEqual([recent])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("wakes a held subject when it comes due, and lets go of the timer once it's decided again", () =>
    Effect.gen(function*() {
      const home = yield* account()
      const until = Decision.Disposition.cases.Held.make({ until: minutes(30) })

      const timers = yield* Effect.gen(function*() {
        yield* DecisionFiles.record([decided(mail, minutes(1), until)])

        const set = yield* SignalFiles.all()

        yield* DecisionFiles.record([decided(mail, minutes(2), told)])

        return { set, after: yield* SignalFiles.all() }
      }).pipe(Effect.provideService(Home, home))

      expect(timers.set.map(({ kind, subject, at }) => ({ kind, subject, at }))).toEqual([
        { kind: Decision.comeBack, subject: mail, at: minutes(30) }
      ])
      expect(timers.after).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
