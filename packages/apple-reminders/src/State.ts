import { Option, Record, Schema } from "effect"
import { Time } from "eld"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"
import type * as OwnWrites from "./OwnWrites.ts"
import * as Subjects from "./Subjects.ts"
import * as Wire from "./Wire.ts"

const Snapshot = Schema.Struct({
  polledAt: Time.EpochMillis,
  items: Schema.Record(Wire.ReminderId, Wire.Completed)
}).annotate({ identifier: "AppleRemindersListSnapshot" })

type Snapshot = typeof Snapshot.Type

export const State = Schema.Struct({
  lists: Schema.Record(Wire.ListName, Snapshot)
}).annotate({ identifier: "AppleRemindersWatchState" })

export type State = typeof State.Type

export const empty: State = { lists: {} }

const kindFor: Record<OwnWrites.Action, Kind.Kind> = {
  added: Kind.Kind.make("apple-reminders/added"),
  completed: Kind.Kind.make("apple-reminders/completed")
}

const transition = (
  items: Readonly<Record<Wire.ReminderId, Wire.Completed>>,
  reminder: Wire.Reminder
): Option.Option<OwnWrites.Action> => {
  const prior = Record.get(items, reminder.id)

  if (reminder.completed) {
    return Option.isNone(prior) || !prior.value ? Option.some("completed") : Option.none()
  }

  return Option.isNone(prior) ? Option.some("added") : Option.none()
}

const signalFor = (
  action: OwnWrites.Action,
  id: Wire.ReminderId,
  list: Wire.ListName,
  at: Time.EpochMillis
): Signal.Draft => ({
  kind: kindFor[action],
  key: Signal.Key.make(`${action}:${id}`),
  subject: Subjects.reminder(id),
  at,
  data: { id, list }
})

interface Diff {
  readonly signals: ReadonlyArray<Signal.Draft>
  readonly next: Snapshot
}

export const diff = (
  previous: Option.Option<Snapshot>,
  list: Wire.ListName,
  current: ReadonlyArray<Wire.Reminder>,
  ownWrites: ReadonlyArray<OwnWrites.Write>,
  pollStart: Time.EpochMillis
): Diff => {
  const entries: Array<readonly [Wire.ReminderId, Wire.Completed]> = current.map((item) => [item.id, item.completed])
  const next: Snapshot = { polledAt: pollStart, items: Record.fromEntries(entries) }

  if (Option.isNone(previous)) return { signals: [], next }

  const since = previous.value.polledAt

  const suppressed = new Set(
    ownWrites.flatMap((entry) => (entry.at >= since ? [`${entry.action}:${entry.id}`] : []))
  )

  const signals: Array<Signal.Draft> = []

  for (const reminder of current) {
    const action = transition(previous.value.items, reminder)

    if (Option.isNone(action)) continue

    if (!suppressed.has(`${action.value}:${reminder.id}`)) {
      signals.push(signalFor(action.value, reminder.id, list, pollStart))
    }
  }

  return { signals, next }
}
