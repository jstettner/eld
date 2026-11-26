import { Array, Option, Record, Schema } from "effect"
import * as Time from "../Time.ts"
import * as Job from "./Job.ts"
import * as Trigger from "./Trigger.ts"

export const State = Schema.Record(Job.Name, Schema.Struct({ since: Time.EpochMillis })).annotate({
  identifier: "State"
})

export type State = typeof State.Type

export const empty: State = {}

export const seen = (state: State, jobs: ReadonlyArray<Job.Job>, now: Time.EpochMillis): State =>
  Record.union(Record.fromIterableWith(jobs, (job) => [job.name, { since: now }]), state, (_, kept) => kept)

export const ran = (state: State, jobs: ReadonlyArray<Job.Job>, at: Time.EpochMillis): State =>
  Record.union(state, Record.fromIterableWith(jobs, (job) => [job.name, { since: at }]), (_, latest) => latest)

export const plan = (state: State, job: Job.Job, now: Time.EpochMillis): Trigger.Plan =>
  Trigger.plan(
    job.trigger,
    Record.get(state, job.name).pipe(Option.match({ onNone: () => now, onSome: ({ since }) => since })),
    now
  )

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
