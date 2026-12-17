import { Option, Record, Schema } from "effect"
import { Time } from "eld"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"
import { createHash } from "node:crypto"
import type * as OwnWrites from "./OwnWrites.ts"
import * as Subjects from "./Subjects.ts"
import * as Wire from "./Wire.ts"

const MILLIS_PER_MINUTE = 60_000

const Fingerprint = Schema.NonEmptyString.pipe(Schema.brand("AppleRemindersFingerprint"))

type Fingerprint = typeof Fingerprint.Type

const PendingAction = Schema.Literals(["added", "updated"])

type PendingAction = typeof PendingAction.Type

const Pending = Schema.Struct({
  action: PendingAction,
  until: Time.EpochMillis
}).annotate({ identifier: "AppleRemindersPendingSignal" })

type Pending = typeof Pending.Type

const Item = Schema.Struct({
  completed: Wire.Completed,
  fingerprint: Fingerprint,
  pending: Schema.optional(Pending)
}).annotate({ identifier: "AppleRemindersItemSnapshot" })

type Item = typeof Item.Type

const Snapshot = Schema.Struct({
  polledAt: Time.EpochMillis,
  items: Schema.Record(Wire.ReminderId, Item)
}).annotate({ identifier: "AppleRemindersListSnapshot" })

type Snapshot = typeof Snapshot.Type

export const State = Schema.Struct({
  lists: Schema.Record(Wire.ListName, Snapshot)
}).annotate({ identifier: "AppleRemindersWatchState" })

export type State = typeof State.Type

export const empty: State = { lists: {} }

const kindFor: Record<OwnWrites.Action, Kind.Kind> = {
  added: Kind.Kind.make("apple-reminders/added"),
  updated: Kind.Kind.make("apple-reminders/updated"),
  completed: Kind.Kind.make("apple-reminders/completed")
}

const keyFor = (action: OwnWrites.Action, id: Wire.ReminderId): Signal.Key => Signal.Key.make(`${action}:${id}`)

const fingerprint = (reminder: Wire.Reminder): Fingerprint =>
  Fingerprint.make(
    createHash("sha256")
      .update(
        JSON.stringify([
          reminder.title,
          reminder.notes ?? "",
          reminder.url ?? "",
          reminder.due ?? "",
          reminder.priority
        ])
      )
      .digest("hex")
      .slice(0, 32)
  )

const signalFor = (
  action: OwnWrites.Action,
  id: Wire.ReminderId,
  list: Wire.ListName,
  at: Time.EpochMillis
): Signal.Draft => ({
  kind: kindFor[action],
  key: keyFor(action, id),
  subject: Subjects.reminder(id),
  at,
  data: { id, list }
})

interface Cancellation {
  readonly kind: Kind.Kind
  readonly key: Signal.Key
}

interface Diff {
  readonly signals: ReadonlyArray<Signal.Draft>
  readonly cancellations: ReadonlyArray<Cancellation>
  readonly next: Snapshot
}

const activePending = (item: Item, pollStart: Time.EpochMillis): Option.Option<Pending> =>
  Option.filter(Option.fromNullishOr(item.pending), (pending) => pollStart < pending.until)

const cancellationFor = (pending: Pending, id: Wire.ReminderId): Cancellation => ({
  kind: kindFor[pending.action],
  key: keyFor(pending.action, id)
})

export const diff = (
  previous: Option.Option<Snapshot>,
  list: Wire.ListName,
  current: ReadonlyArray<Wire.Reminder>,
  ownWrites: ReadonlyArray<OwnWrites.Write>,
  pollStart: Time.EpochMillis,
  debounce: Time.Minutes
): Diff => {
  if (Option.isNone(previous)) {
    const entries: Array<readonly [Wire.ReminderId, Item]> = current.map((item) => [
      item.id,
      { completed: item.completed, fingerprint: fingerprint(item) }
    ])

    return { signals: [], cancellations: [], next: { polledAt: pollStart, items: Record.fromEntries(entries) } }
  }

  const prevItems = previous.value.items
  const since = previous.value.polledAt
  const debouncedAt = Time.EpochMillis.make(pollStart + debounce * MILLIS_PER_MINUTE)

  const suppressed = new Set(
    ownWrites.flatMap((entry) => (entry.at >= since ? [`${entry.action}:${entry.id}`] : []))
  )

  const signals: Array<Signal.Draft> = []
  const cancellations: Array<Cancellation> = []
  const nextEntries: Array<readonly [Wire.ReminderId, Item]> = []
  const seen = new Set<Wire.ReminderId>()

  for (const reminder of current) {
    seen.add(reminder.id)

    const fp = fingerprint(reminder)
    const prior = Record.get(prevItems, reminder.id)
    const pending = Option.flatMap(prior, (item) => activePending(item, pollStart))

    if (reminder.completed) {
      if (Option.isSome(pending)) cancellations.push(cancellationFor(pending.value, reminder.id))

      const newlyCompleted = Option.isNone(prior) || !prior.value.completed

      if (newlyCompleted && !suppressed.has(`completed:${reminder.id}`)) {
        signals.push(signalFor("completed", reminder.id, list, pollStart))
      }

      nextEntries.push([reminder.id, { completed: reminder.completed, fingerprint: fp }])
      continue
    }

    if (Option.isNone(prior)) {
      if (suppressed.has(`added:${reminder.id}`)) {
        nextEntries.push([reminder.id, { completed: reminder.completed, fingerprint: fp }])
        continue
      }

      signals.push(signalFor("added", reminder.id, list, debouncedAt))
      nextEntries.push([
        reminder.id,
        { completed: reminder.completed, fingerprint: fp, pending: { action: "added", until: debouncedAt } }
      ])
      continue
    }

    const changed = prior.value.completed || prior.value.fingerprint !== fp

    if (!changed || suppressed.has(`updated:${reminder.id}`)) {
      nextEntries.push([
        reminder.id,
        { completed: reminder.completed, fingerprint: fp, pending: Option.getOrUndefined(pending) }
      ])
      continue
    }

    const action: PendingAction = Option.isSome(pending) && pending.value.action === "added" ? "added" : "updated"

    signals.push(signalFor(action, reminder.id, list, debouncedAt))
    nextEntries.push([
      reminder.id,
      { completed: reminder.completed, fingerprint: fp, pending: { action, until: debouncedAt } }
    ])
  }

  for (const [id, item] of Object.entries(prevItems)) {
    const reminderId = Wire.ReminderId.make(id)

    if (seen.has(reminderId)) continue

    const pending = activePending(item, pollStart)

    if (Option.isSome(pending)) cancellations.push(cancellationFor(pending.value, reminderId))
  }

  return {
    signals,
    cancellations,
    next: { polledAt: pollStart, items: Record.fromEntries(nextEntries) }
  }
}
