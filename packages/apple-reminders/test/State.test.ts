import { describe, expect, it } from "@effect/vitest"
import { Option } from "effect"
import { Time } from "eld"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"
import type * as OwnWrites from "../src/OwnWrites.ts"
import * as State from "../src/State.ts"
import * as Wire from "../src/Wire.ts"

const TODAY = Wire.ListName.make("Today")

const DEBOUNCE = Time.Minutes.make(3)

const DEBOUNCE_MS = DEBOUNCE * 60_000

const T0 = Time.EpochMillis.make(1_700_000_000_000)

const atMinutes = (minutes: number) => Time.EpochMillis.make(T0 + minutes * 60_000)

const reminder = (
  id: string,
  completed: boolean,
  overrides: {
    readonly list?: Wire.ListName
    readonly title?: string
    readonly notes?: string | null
    readonly url?: string | null
    readonly due?: string | null
    readonly priority?: Wire.Priority
  } = {}
): Wire.Reminder => ({
  id: Wire.ReminderId.make(id),
  list: overrides.list ?? TODAY,
  title: Wire.Title.make(overrides.title ?? "Private reminder title"),
  notes: overrides.notes === undefined
    ? Wire.Notes.make("Private reminder notes")
    : overrides.notes === null
    ? null
    : Wire.Notes.make(overrides.notes),
  url: overrides.url === undefined || overrides.url === null ? null : Wire.Url.make(overrides.url),
  due: overrides.due === undefined || overrides.due === null ? null : Wire.Due.make(overrides.due),
  priority: overrides.priority ?? "none",
  completed: Wire.Completed.make(completed)
})

const baseline = (reminders: ReadonlyArray<Wire.Reminder>, at: Time.EpochMillis = T0) =>
  Option.some(State.diff(Option.none(), TODAY, reminders, [], at, DEBOUNCE).next)

const ownWrite = (id: string, action: OwnWrites.Action, at: Time.EpochMillis): OwnWrites.Write => ({
  id: Wire.ReminderId.make(id),
  action,
  at
})

describe("State.diff", () => {
  it("records baseline without emitting signals or leaking content into watch state", () => {
    const result = State.diff(
      Option.none(),
      TODAY,
      [
        reminder("r1", false, { title: "Secret baseline title", notes: "Secret baseline notes" }),
        reminder("r2", true)
      ],
      [],
      T0,
      DEBOUNCE
    )

    expect(result.signals).toEqual([])
    expect(result.cancellations).toEqual([])
    expect(Object.keys(result.next.items)).toEqual(["r1", "r2"])
    expect(result.next.items[Wire.ReminderId.make("r1")]?.completed).toBe(false)
    expect(result.next.items[Wire.ReminderId.make("r2")]?.completed).toBe(true)
    expect(JSON.stringify(result.next)).not.toContain("Secret baseline")
  })

  it("debounces apple-reminders/added with references only and pushes the timer forward if edited before settle", () => {
    const t1 = atMinutes(1)
    const t2 = atMinutes(3)
    const t3 = atMinutes(5)

    const added = reminder("r2", false, { title: "Sensitive title", notes: "Sensitive notes" })
    const first = State.diff(baseline([reminder("r1", false)]), TODAY, [reminder("r1", false), added], [], t1, DEBOUNCE)

    expect(first.cancellations).toEqual([])
    expect(first.signals).toEqual([
      {
        kind: Kind.Kind.make("apple-reminders/added"),
        key: Signal.Key.make("added:r2"),
        subject: Signal.Subject.make("apple-reminders:r2"),
        at: Time.EpochMillis.make(t1 + DEBOUNCE_MS),
        data: { id: Wire.ReminderId.make("r2"), list: TODAY }
      }
    ])
    expect(JSON.stringify(first.signals)).not.toContain("Sensitive title")
    expect(JSON.stringify(first.signals)).not.toContain("Sensitive notes")

    const editedBeforeSettle = reminder("r2", false, { title: "Sensitive title", notes: "Added detail" })

    const pushed = State.diff(
      Option.some(first.next),
      TODAY,
      [reminder("r1", false), editedBeforeSettle],
      [],
      t2,
      DEBOUNCE
    )

    expect(pushed.cancellations).toEqual([])
    expect(pushed.signals).toEqual([
      {
        kind: Kind.Kind.make("apple-reminders/added"),
        key: Signal.Key.make("added:r2"),
        subject: Signal.Subject.make("apple-reminders:r2"),
        at: Time.EpochMillis.make(t2 + DEBOUNCE_MS),
        data: { id: Wire.ReminderId.make("r2"), list: TODAY }
      }
    ])

    const quiet = State.diff(
      Option.some(pushed.next),
      TODAY,
      [reminder("r1", false), editedBeforeSettle],
      [],
      t3,
      DEBOUNCE
    )

    expect(quiet.signals).toEqual([])
    expect(quiet.cancellations).toEqual([])
  })

  it("debounces apple-reminders/updated when fields change and resets timer on continued edits", () => {
    const t1 = atMinutes(2)
    const t2 = atMinutes(4)
    const initial = reminder("r1", false, { title: "Draft proposal", notes: null, priority: "low" })
    const base = baseline([initial])

    const nullVsEmpty = State.diff(
      base,
      TODAY,
      [reminder("r1", false, { title: "Draft proposal", notes: "", priority: "low" })],
      [],
      t1,
      DEBOUNCE
    )

    expect(nullVsEmpty.signals).toEqual([])

    const editedOnce = reminder("r1", false, {
      title: "Draft proposal for Q2",
      notes: "Include budget",
      due: "2026-12-20",
      priority: "high"
    })

    const firstEdit = State.diff(base, TODAY, [editedOnce], [], t1, DEBOUNCE)

    expect(firstEdit.signals).toEqual([
      {
        kind: Kind.Kind.make("apple-reminders/updated"),
        key: Signal.Key.make("updated:r1"),
        subject: Signal.Subject.make("apple-reminders:r1"),
        at: Time.EpochMillis.make(t1 + DEBOUNCE_MS),
        data: { id: Wire.ReminderId.make("r1"), list: TODAY }
      }
    ])

    const editedTwice = reminder("r1", false, {
      title: "Draft proposal for Q2 + roadmap",
      notes: "Include budget",
      due: "2026-12-20",
      priority: "high"
    })

    const secondEdit = State.diff(Option.some(firstEdit.next), TODAY, [editedTwice], [], t2, DEBOUNCE)

    expect(secondEdit.signals).toEqual([
      {
        kind: Kind.Kind.make("apple-reminders/updated"),
        key: Signal.Key.make("updated:r1"),
        subject: Signal.Subject.make("apple-reminders:r1"),
        at: Time.EpochMillis.make(t2 + DEBOUNCE_MS),
        data: { id: Wire.ReminderId.make("r1"), list: TODAY }
      }
    ])
  })

  it("emits apple-reminders/completed immediately and cancels any pending added or updated signal", () => {
    const t1 = atMinutes(1)
    const t2 = atMinutes(2)
    const base = baseline([reminder("r1", false), reminder("r2", true)])

    const addedPending = State.diff(
      base,
      TODAY,
      [
        reminder("r1", false, { title: "Changed scope" }),
        reminder("r2", true),
        reminder("r3", false)
      ],
      [],
      t1,
      DEBOUNCE
    )

    const completed = State.diff(
      Option.some(addedPending.next),
      TODAY,
      [
        reminder("r1", true, { title: "Changed scope" }),
        reminder("r2", true),
        reminder("r3", true)
      ],
      [],
      t2,
      DEBOUNCE
    )

    expect(completed.cancellations).toEqual([
      { kind: Kind.Kind.make("apple-reminders/updated"), key: Signal.Key.make("updated:r1") },
      { kind: Kind.Kind.make("apple-reminders/added"), key: Signal.Key.make("added:r3") }
    ])
    expect(completed.signals).toEqual([
      {
        kind: Kind.Kind.make("apple-reminders/completed"),
        key: Signal.Key.make("completed:r1"),
        subject: Signal.Subject.make("apple-reminders:r1"),
        at: t2,
        data: { id: Wire.ReminderId.make("r1"), list: TODAY }
      },
      {
        kind: Kind.Kind.make("apple-reminders/completed"),
        key: Signal.Key.make("completed:r3"),
        subject: Signal.Subject.make("apple-reminders:r3"),
        at: t2,
        data: { id: Wire.ReminderId.make("r3"), list: TODAY }
      }
    ])
  })

  it("cancels pending debounced signals when an item is deleted before settle", () => {
    const t1 = atMinutes(1)
    const t2 = atMinutes(2)
    const base = baseline([reminder("r1", false)])
    const added = State.diff(base, TODAY, [reminder("r1", false), reminder("r2", false)], [], t1, DEBOUNCE)

    const deleted = State.diff(Option.some(added.next), TODAY, [reminder("r1", false)], [], t2, DEBOUNCE)

    expect(deleted.signals).toEqual([])
    expect(deleted.cancellations).toEqual([
      { kind: Kind.Kind.make("apple-reminders/added"), key: Signal.Key.make("added:r2") }
    ])
    expect(Object.keys(deleted.next.items)).toEqual(["r1"])
  })

  it("suppresses transitions matching own writes at or after previous polledAt and ignores older writes", () => {
    const t1 = atMinutes(1)
    const older = ownWrite("r3", "added", Time.EpochMillis.make(T0 - 1))
    const atBoundary = ownWrite("r1", "completed", T0)
    const recentAdd = ownWrite("r2", "added", Time.EpochMillis.make(T0 + 10_000))
    const recentUpdate = ownWrite("r4", "updated", Time.EpochMillis.make(T0 + 20_000))

    const result = State.diff(
      baseline([reminder("r1", false), reminder("r4", false)]),
      TODAY,
      [
        reminder("r1", true),
        reminder("r2", false),
        reminder("r3", false),
        reminder("r4", false, { title: "Updated by eld" })
      ],
      [older, atBoundary, recentAdd, recentUpdate],
      t1,
      DEBOUNCE
    )

    expect(result.signals).toEqual([
      {
        kind: Kind.Kind.make("apple-reminders/added"),
        key: Signal.Key.make("added:r3"),
        subject: Signal.Subject.make("apple-reminders:r3"),
        at: Time.EpochMillis.make(t1 + DEBOUNCE_MS),
        data: { id: Wire.ReminderId.make("r3"), list: TODAY }
      }
    ])
  })

  it("emits debounced updated on reopen and immediate completed when re-completed externally", () => {
    const t1 = atMinutes(1)
    const t2 = atMinutes(2)
    const ownComplete = ownWrite("r1", "completed", Time.EpochMillis.make(T0 - 30_000))

    const reopened = State.diff(
      baseline([reminder("r1", true)]),
      TODAY,
      [reminder("r1", false)],
      [ownComplete],
      t1,
      DEBOUNCE
    )

    expect(reopened.signals).toEqual([
      {
        kind: Kind.Kind.make("apple-reminders/updated"),
        key: Signal.Key.make("updated:r1"),
        subject: Signal.Subject.make("apple-reminders:r1"),
        at: Time.EpochMillis.make(t1 + DEBOUNCE_MS),
        data: { id: Wire.ReminderId.make("r1"), list: TODAY }
      }
    ])

    const recompleted = State.diff(
      Option.some(reopened.next),
      TODAY,
      [reminder("r1", true)],
      [ownComplete],
      t2,
      DEBOUNCE
    )

    expect(recompleted.cancellations).toEqual([
      { kind: Kind.Kind.make("apple-reminders/updated"), key: Signal.Key.make("updated:r1") }
    ])
    expect(recompleted.signals).toEqual([
      {
        kind: Kind.Kind.make("apple-reminders/completed"),
        key: Signal.Key.make("completed:r1"),
        subject: Signal.Subject.make("apple-reminders:r1"),
        at: t2,
        data: { id: Wire.ReminderId.make("r1"), list: TODAY }
      }
    ])
  })
})
