import { Array, Option, Order, Schema } from "effect"
import * as Environment from "../Environment/Environment.ts"
import * as Kind from "../Signal/Kind.ts"
import * as Signal from "../Signal/Signal.ts"
import * as Time from "../Time.ts"

export const Disposition = Schema.TaggedUnion({
  Told: {},
  Asked: {},
  Held: { until: Schema.optional(Time.EpochMillis) },
  Silent: {}
}).annotate({ identifier: "DecisionDisposition" })

export type Disposition = typeof Disposition.Type

export const Entry = Schema.TaggedUnion({
  Arrived: { subject: Signal.Subject, at: Time.EpochMillis, kind: Kind.Kind },
  Decided: { subject: Signal.Subject, at: Time.EpochMillis, disposition: Disposition, by: Environment.Run }
}).annotate({ identifier: "DecisionEntry" })

export type Entry = typeof Entry.Type

export type Decided = typeof Entry.cases.Decided.Type

const KEPT = Time.Minutes.make(30 * 24 * 60)

const byTime = Order.mapInput(Order.Number, (entry: Entry) => entry.at)

const subjects = (entries: ReadonlyArray<Entry>): ReadonlyArray<Signal.Subject> =>
  Array.dedupe(entries.map((entry) => entry.subject))

const decisions = (entries: ReadonlyArray<Entry>, subject: Signal.Subject): ReadonlyArray<Decided> =>
  entries.filter(Entry.guards.Decided).filter((entry) => entry.subject === subject)

export const latest = (entries: ReadonlyArray<Entry>, subject: Signal.Subject): Option.Option<Decided> =>
  Array.last(Array.sort(decisions(entries, subject), byTime))

export const arrivals = (signals: ReadonlyArray<Signal.Signal>): ReadonlyArray<Entry> =>
  signals.flatMap((signal) =>
    signal.subject === undefined
      ? []
      : [Entry.cases.Arrived.make({ subject: signal.subject, at: signal.at, kind: signal.kind })]
  )

export const held = (entries: ReadonlyArray<Entry>): ReadonlyArray<Decided> =>
  subjects(entries).flatMap((subject) =>
    Option.toArray(Option.filter(latest(entries, subject), (decided) => Disposition.guards.Held(decided.disposition)))
  )

export const unrecorded = (
  taken: ReadonlyArray<Signal.Signal>,
  entries: ReadonlyArray<Entry>,
  since: Time.EpochMillis
): ReadonlyArray<Signal.Subject> =>
  Array.dedupe(taken.flatMap((signal) => signal.subject === undefined ? [] : [signal.subject])).filter(
    (subject) => !decisions(entries, subject).some((decided) => decided.at >= since)
  )

const iso = (at: Time.EpochMillis): string => new Date(at).toISOString()

const what = (disposition: Disposition): string =>
  Disposition.match(disposition, {
    Told: () => "told them",
    Asked: () => "asked them",
    Held: ({ until }) => until === undefined ? "held it for later" : `held it until ${iso(until)}`,
    Silent: () => "said nothing"
  })

const where = (run: Environment.Run): string =>
  Environment.Run.match(run, {
    Interactive: () => "in the terminal",
    Job: ({ job }) => `by the job ${job}`,
    Chat: ({ thread }) => `in the chat with ${thread}`
  })

export const describe = (decided: Decided): string =>
  `${what(decided.disposition)}, at ${iso(decided.at)} ${where(decided.by)}`

export const prune = (entries: ReadonlyArray<Entry>, now: Time.EpochMillis): ReadonlyArray<Entry> => {
  const cutoff = now - KEPT * 60_000

  const kept = new Set(
    subjects(entries).filter((subject) =>
      entries.some((entry) => entry.subject === subject && entry.at >= cutoff)
      || Option.exists(latest(entries, subject), (decided) => Disposition.guards.Held(decided.disposition))
    )
  )

  return entries.filter((entry) => kept.has(entry.subject))
}
