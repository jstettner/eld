import { describe, expect, it } from "@effect/vitest"
import { Option } from "effect"
import { Time, Trigger } from "eld"
import * as Kind from "eld/Signal/Kind"

const at = (iso: string): Time.EpochMillis => Time.EpochMillis.make(Date.parse(iso))

const nightly = Trigger.Trigger.cases.Cron.make({
  expression: Trigger.Expression.make("0 3 * * *"),
  zone: Trigger.Zone.make("America/New_York")
})

const every = (minutes: number): Trigger.Trigger =>
  Trigger.Trigger.cases.Every.make({ minutes: Time.Minutes.make(minutes) })

describe("Trigger", () => {
  it("refuses an expression Cron can't parse", () => {
    expect(() => Trigger.Expression.make("every night")).toThrow()
  })

  it("refuses a zone that isn't one", () => {
    expect(() => Trigger.Zone.make("Mars/Olympus")).toThrow()
  })

  it("gives a cron without a zone the person's zone, and keeps a cron's own zone", () => {
    const tokyo = Trigger.Zone.make("Asia/Tokyo")
    const plain = Trigger.Trigger.cases.Cron.make({ expression: Trigger.Expression.make("0 3 * * *") })

    expect(Trigger.inZone(plain, Option.some(tokyo))).toEqual(
      Trigger.Trigger.cases.Cron.make({ expression: Trigger.Expression.make("0 3 * * *"), zone: tokyo })
    )
    expect(Trigger.inZone(nightly, Option.some(tokyo))).toEqual(nightly)
    expect(Trigger.inZone(plain, Option.none())).toEqual(plain)
    expect(Trigger.inZone(every(30), Option.some(tokyo))).toEqual(every(30))
  })

  it("refuses an interval that never fires", () => {
    expect(() => every(0)).toThrow()
  })

  it("fires a cron in its own zone", () => {
    expect(Trigger.nextAfter(nightly, at("2026-11-25T12:00:00Z"))).toEqual(Option.some(at("2026-11-26T08:00:00Z")))
  })

  it("fires strictly after the given instant", () => {
    expect(Trigger.nextAfter(nightly, at("2026-11-26T08:00:00Z"))).toEqual(Option.some(at("2026-11-27T08:00:00Z")))
  })

  it("has no time of its own for a job that waits for signals", () => {
    const signals = Trigger.Trigger.cases.Signals.make({ kinds: [Kind.Kind.make("ontology/remind")] })

    expect(Trigger.nextAfter(signals, at("2026-11-25T12:00:00Z"))).toEqual(Option.none())
    expect(Trigger.plan(signals, at("2026-11-25T12:00:00Z"), at("2026-11-26T12:00:00Z"))._tag).toBe("Idle")
  })

  it("waits until the next fire", () => {
    expect(Trigger.plan(every(30), at("2026-11-25T12:00:00Z"), at("2026-11-25T12:10:00Z"))).toEqual(
      Trigger.Plan.cases.Wait.make({ until: at("2026-11-25T12:30:00Z") })
    )
  })

  it("runs once a fire has passed", () => {
    expect(Trigger.plan(every(30), at("2026-11-25T12:00:00Z"), at("2026-11-25T12:30:00Z"))._tag).toBe("Run")
  })

  it("collapses fires missed while asleep into one run", () => {
    const woke = at("2026-11-25T20:00:00Z")

    expect(Trigger.plan(every(30), at("2026-11-25T12:00:00Z"), woke)._tag).toBe("Run")
    expect(Trigger.plan(every(30), woke, woke)).toEqual(
      Trigger.Plan.cases.Wait.make({ until: at("2026-11-25T20:30:00Z") })
    )
  })
})
