import { describe, expect, it } from "@effect/vitest"
import { Option } from "effect"
import { Time } from "eld"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"
import type * as OwnWrites from "../src/OwnWrites.ts"
import * as State from "../src/State.ts"
import * as Wire from "../src/Wire.ts"

const TODAY = Wire.ListName.make("Today")

const T0 = Time.EpochMillis.make(1_700_000_000_000)

const T1 = Time.EpochMillis.make(T0 + 60_000)

const reminder = (
  id: string,
  completed: boolean,
  list: Wire.ListName = TODAY,
  title = "Private reminder title",
  notes = "Private reminder notes"
): Wire.Reminder => ({
  id: Wire.ReminderId.make(id),
  list,
  title: Wire.Title.make(title),
  notes: Wire.Notes.make(notes),
  priority: "none",
  completed: Wire.Completed.make(completed)
})

const snapshot = (polledAt: Time.EpochMillis, items: Record<string, boolean>) =>
  Option.some({
    polledAt,
    items: Object.fromEntries(
      Object.entries(items).map(([id, completed]) => [Wire.ReminderId.make(id), Wire.Completed.make(completed)])
    )
  })

const ownWrite = (id: string, action: OwnWrites.Action, at: Time.EpochMillis): OwnWrites.Write => ({
  id: Wire.ReminderId.make(id),
  action,
  at
})

describe("State.diff", () => {
  it("records baseline without emitting signals on first poll", () => {
    const result = State.diff(Option.none(), TODAY, [reminder("r1", false), reminder("r2", true)], [], T0)

    expect(result.signals).toEqual([])
    expect(result.next).toEqual({ polledAt: T0, items: { r1: false, r2: true } })
  })

  it("emits apple-reminders/added with references only for external open additions", () => {
    const added = reminder("r2", false, TODAY, "Sensitive title", "Sensitive notes")
    const result = State.diff(snapshot(T0, { r1: false }), TODAY, [reminder("r1", false), added], [], T1)

    expect(result.signals).toEqual([
      {
        kind: Kind.Kind.make("apple-reminders/added"),
        key: Signal.Key.make("added:r2"),
        subject: Signal.Subject.make("apple-reminders:r2"),
        at: T1,
        data: { id: Wire.ReminderId.make("r2"), list: TODAY }
      }
    ])
    expect(JSON.stringify(result.signals)).not.toContain("Sensitive title")
    expect(JSON.stringify(result.signals)).not.toContain("Sensitive notes")
    expect(result.next).toEqual({ polledAt: T1, items: { r1: false, r2: false } })
  })

  it("emits apple-reminders/completed for open-to-completed transitions and newly seen completed items", () => {
    const result = State.diff(
      snapshot(T0, { r1: false, r2: true }),
      TODAY,
      [reminder("r1", true), reminder("r2", true), reminder("r3", true)],
      [],
      T1
    )

    expect(result.signals).toEqual([
      {
        kind: Kind.Kind.make("apple-reminders/completed"),
        key: Signal.Key.make("completed:r1"),
        subject: Signal.Subject.make("apple-reminders:r1"),
        at: T1,
        data: { id: Wire.ReminderId.make("r1"), list: TODAY }
      },
      {
        kind: Kind.Kind.make("apple-reminders/completed"),
        key: Signal.Key.make("completed:r3"),
        subject: Signal.Subject.make("apple-reminders:r3"),
        at: T1,
        data: { id: Wire.ReminderId.make("r3"), list: TODAY }
      }
    ])
  })

  it("suppresses transitions matching own writes at or after previous polledAt and ignores older writes", () => {
    const older = ownWrite("r3", "added", Time.EpochMillis.make(T0 - 1))
    const atBoundary = ownWrite("r1", "completed", T0)
    const recent = ownWrite("r2", "added", Time.EpochMillis.make(T0 + 10_000))

    const result = State.diff(
      snapshot(T0, { r1: false }),
      TODAY,
      [reminder("r1", true), reminder("r2", false), reminder("r3", false)],
      [older, atBoundary, recent],
      T1
    )

    expect(result.signals).toEqual([
      {
        kind: Kind.Kind.make("apple-reminders/added"),
        key: Signal.Key.make("added:r3"),
        subject: Signal.Subject.make("apple-reminders:r3"),
        at: T1,
        data: { id: Wire.ReminderId.make("r3"), list: TODAY }
      }
    ])
  })

  it("emits apple-reminders/completed again after a reminder is re-opened and re-completed externally", () => {
    const ownComplete = ownWrite("r1", "completed", Time.EpochMillis.make(T0 - 30_000))
    const reopened = State.diff(snapshot(T0, { r1: true }), TODAY, [reminder("r1", false)], [ownComplete], T1)

    expect(reopened.signals).toEqual([])

    const t2 = Time.EpochMillis.make(T1 + 60_000)
    const recompleted = State.diff(Option.some(reopened.next), TODAY, [reminder("r1", true)], [ownComplete], t2)

    expect(recompleted.signals).toHaveLength(1)
    expect(recompleted.signals[0]?.kind).toBe("apple-reminders/completed")
  })

  it("drops deleted reminders from state without emitting signals", () => {
    const result = State.diff(snapshot(T0, { r1: false, r2: true }), TODAY, [reminder("r1", false)], [], T1)

    expect(result.signals).toEqual([])
    expect(result.next).toEqual({ polledAt: T1, items: { r1: false } })
  })
})
