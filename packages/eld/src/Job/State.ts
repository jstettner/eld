import { Array, Effect, Option, Order, Record, Schema } from "effect"
import type * as Kind from "../Signal/Kind.ts"
import * as Signal from "../Signal/Signal.ts"
import * as Time from "../Time.ts"
import * as Job from "./Job.ts"
import * as Trigger from "./Trigger.ts"

const Entry = Schema.Struct({
  since: Time.EpochMillis,
  waiting: Schema.Array(Signal.Signal).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  retryAt: Schema.optional(Time.EpochMillis)
}).annotate({ identifier: "JobState" })

type Entry = typeof Entry.Type

export const State = Schema.Record(Job.Name, Entry).annotate({ identifier: "State" })

export type State = typeof State.Type

export const empty: State = {}

const retryAfter = Time.Minutes.make(5)

const entryOf = (state: State, job: Job.Job): Option.Option<Entry> => Record.get(state, job.name)

const update = (state: State, job: Job.Name, change: (entry: Entry) => Entry): State =>
  Option.match(Record.get(state, job), {
    onNone: () => state,
    onSome: (entry) => Record.set(state, job, change(entry))
  })

export const seen = (state: State, jobs: ReadonlyArray<Job.Job>, now: Time.EpochMillis): State =>
  Record.union(
    Record.fromIterableWith(jobs, (job): [Job.Name, Entry] => [job.name, { since: now, waiting: [] }]),
    state,
    (_, kept) => kept
  )

export const ran = (state: State, jobs: ReadonlyArray<Job.Job>, at: Time.EpochMillis): State =>
  jobs.reduce(
    (each, job) =>
      Record.set(
        each,
        job.name,
        Option.match(entryOf(each, job), {
          onNone: (): Entry => ({ since: at, waiting: [] }),
          onSome: (entry): Entry => ({ ...entry, since: at })
        })
      ),
    state
  )

export const waiting = (state: State, job: Job.Job): ReadonlyArray<Signal.Signal> =>
  Option.match(entryOf(state, job), { onNone: () => [], onSome: (entry) => entry.waiting })

const kindsOf = (job: Job.Job): ReadonlyArray<Kind.Kind> =>
  Trigger.Trigger.match(job.trigger, {
    Cron: () => [],
    Every: () => [],
    Signals: ({ kinds }) => kinds
  })

export interface Delivery {
  readonly state: State
  readonly handled: ReadonlyArray<Signal.Signal>
  readonly dropped: ReadonlyArray<Signal.Signal>
}

export const deliver = (
  state: State,
  jobs: ReadonlyArray<Job.Job>,
  signals: ReadonlyArray<Signal.Signal>,
  now: Time.EpochMillis
): Delivery => {
  const due = Array.sortWith(
    signals.filter((signal) => Signal.isDue(signal, now)),
    (signal) => signal.at,
    Order.Number
  )

  const takers = (signal: Signal.Signal) => jobs.filter((job) => kindsOf(job).includes(signal.kind))

  const delivered = jobs.reduce(
    (each, job) =>
      update(each, job.name, (entry) => ({
        ...entry,
        waiting: [
          ...entry.waiting,
          ...due.filter((signal) =>
            takers(signal).includes(job) && !entry.waiting.some((already) => already.id === signal.id)
          )
        ]
      })),
    state
  )

  return { state: delivered, handled: due, dropped: due.filter((signal) => takers(signal).length === 0) }
}

const finished = (state: State, job: Job.Name, taken: ReadonlyArray<Signal.Signal>): State =>
  update(state, job, (entry) => ({
    since: entry.since,
    waiting: entry.waiting.filter((signal) => !taken.some((each) => each.id === signal.id))
  }))

const failed = (state: State, job: Job.Name, at: Time.EpochMillis): State =>
  update(state, job, (entry) => ({ ...entry, retryAt: Time.EpochMillis.make(at + retryAfter * 60_000) }))

export const Outcome = Schema.TaggedUnion({
  Succeeded: { job: Job.Name, taken: Schema.Array(Signal.Signal) },
  Failed: { job: Job.Name, at: Time.EpochMillis }
}).annotate({ identifier: "JobOutcome" })

export type Outcome = typeof Outcome.Type

export const settle = (state: State, outcomes: ReadonlyArray<Outcome>): State =>
  outcomes.reduce(
    (each, outcome) =>
      Outcome.match(outcome, {
        Succeeded: ({ job, taken }) => finished(each, job, taken),
        Failed: ({ job, at }) => failed(each, job, at)
      }),
    state
  )

export const plan = (state: State, job: Job.Job, now: Time.EpochMillis): Trigger.Plan => {
  const entry = entryOf(state, job)

  const scheduled = Trigger.plan(
    job.trigger,
    Option.match(entry, { onNone: () => now, onSome: ({ since }) => since }),
    now
  )

  if (!Trigger.Plan.guards.Idle(scheduled)) return scheduled

  return Option.match(Option.filter(entry, (each) => each.waiting.length > 0), {
    onNone: () => scheduled,
    onSome: ({ retryAt }) =>
      retryAt !== undefined && retryAt > now
        ? Trigger.Plan.cases.Wait.make({ until: retryAt })
        : Trigger.Plan.cases.Run.make({})
  })
}

export const due = (
  state: State,
  jobs: ReadonlyArray<Job.Job>,
  busy: ReadonlySet<string>,
  now: Time.EpochMillis
): ReadonlyArray<Job.Job> =>
  Array.dedupeWith(
    jobs.filter((job) => Trigger.Plan.guards.Run(plan(state, job, now)) && !busy.has(Job.sessionKey(job))),
    (a, b) => Job.sessionKey(a) === Job.sessionKey(b)
  )
