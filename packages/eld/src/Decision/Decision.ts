import { Array, type DateTime, Option, Order, Schema } from "effect"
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
  Decided: {
    subject: Signal.Subject,
    at: Time.EpochMillis,
    disposition: Disposition,
    by: Schema.optional(Environment.Run)
  }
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

export const held = (entries: ReadonlyArray<Entry>, now: Time.EpochMillis): ReadonlyArray<Decided> =>
  subjects(entries).flatMap((subject) =>
    Option.toArray(
      Option.filter(
        latest(entries, subject),
        (decided) =>
          Disposition.guards.Held(decided.disposition)
          && (decided.disposition.until === undefined || decided.disposition.until <= now)
      )
    )
  )

export const undecided = (
  taken: ReadonlyArray<Signal.Signal>,
  entries: ReadonlyArray<Entry>
): ReadonlyArray<Signal.Signal> =>
  taken.filter((signal) =>
    signal.subject === undefined || !decisions(entries, signal.subject).some((decided) => decided.at >= signal.at)
  )

export const unrecorded = (
  taken: ReadonlyArray<Signal.Signal>,
  entries: ReadonlyArray<Entry>,
  since: Time.EpochMillis
): ReadonlyArray<Signal.Subject> =>
  Array.dedupe(taken.flatMap((signal) => signal.subject === undefined ? [] : [signal.subject])).filter(
    (subject) => !decisions(entries, subject).some((decided) => decided.at >= since)
  )

const what = (disposition: Disposition, zone: DateTime.TimeZone): string =>
  Disposition.match(disposition, {
    Told: () => "told them",
    Asked: () => "asked them",
    Held: ({ until }) => until === undefined ? "held it for later" : `held it until ${Time.format(until, zone)}`,
    Silent: () => "said nothing"
  })

const where = (run: Environment.Run): string =>
  Environment.Run.match(run, {
    Interactive: () => "in the terminal",
    Job: ({ job }) => `by the job ${job}`,
    Chat: ({ thread }) => `in the chat with ${thread}`
  })

export const describe = (decided: Decided, zone: DateTime.TimeZone): string =>
  [
    `${what(decided.disposition, zone)}, at ${Time.format(decided.at, zone)}`,
    ...(decided.by === undefined ? [] : [where(decided.by)])
  ].join(" ")

export const repeat = (entries: ReadonlyArray<Entry>, subject: Signal.Subject): Option.Option<Decided> =>
  Option.filter(
    latest(entries, subject),
    (decided) =>
      Disposition.guards.Told(decided.disposition)
      && !entries.some((entry) => Entry.guards.Arrived(entry) && entry.subject === subject && entry.at > decided.at)
  )

export const comeBack = Kind.Kind.make("eld/held")

export const Timer = Schema.TaggedUnion({
  Set: { subject: Signal.Subject, at: Time.EpochMillis },
  Clear: { subject: Signal.Subject }
}).annotate({ identifier: "DecisionTimer" })

export type Timer = typeof Timer.Type

export const timer = (decided: Decided): Timer => {
  const clear = () => Timer.cases.Clear.make({ subject: decided.subject })

  return Disposition.match(decided.disposition, {
    Told: clear,
    Asked: clear,
    Held: ({ until }) => until === undefined ? clear() : Timer.cases.Set.make({ subject: decided.subject, at: until }),
    Silent: clear
  })
}

export const repeatedMessage = (subject: Signal.Subject, told: Time.EpochMillis, zone: DateTime.TimeZone): string =>
  `they were already told about ${subject} at ${
    Time.format(told, zone)
  }, and nothing new has arrived on it since: remove only content about ${subject} from the message text and remove it from \`about\` while keeping all other items and their own subjects (if ${subject} is a standing note or collection hub, resend using the specific item's subject instead; don't mention ${subject} while omitting it from \`about\`), or call \`decide\` with \`held\` and \`until\` if it should come back later`

export class Repeated extends Schema.TaggedError<Repeated>()("Repeated", {
  subject: Signal.Subject,
  told: Time.EpochMillis,
  zone: Schema.optional(Time.Zone)
}) {
  override get message(): string {
    return repeatedMessage(this.subject, this.told, Time.resolveZone(Option.fromNullishOr(this.zone)))
  }
}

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
