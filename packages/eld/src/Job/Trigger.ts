import { Cron, DateTime, Option, Result, Schema } from "effect"
import * as Kind from "../Signal/Kind.ts"
import * as Time from "../Time.ts"

export const Expression = Schema.String.check(
  Schema.makeFilter((expression) => Result.isSuccess(Cron.parse(expression)) || "a cron expression")
).pipe(Schema.brand("CronExpression"))

export type Expression = typeof Expression.Type

export const Zone = Schema.String.check(
  Schema.makeFilter((zone) => Option.isSome(DateTime.zoneMakeNamed(zone)) || "an IANA time zone")
).pipe(Schema.brand("Zone"))

export type Zone = typeof Zone.Type

export const Trigger = Schema.TaggedUnion({
  Cron: { expression: Expression, zone: Schema.optional(Zone) },
  Every: { minutes: Time.Minutes },
  Signals: { kinds: Schema.NonEmptyArray(Kind.Kind) }
}).annotate({ identifier: "Trigger" })

export type Trigger = typeof Trigger.Type

export const nextAfter = (trigger: Trigger, after: Time.EpochMillis): Option.Option<Time.EpochMillis> =>
  Trigger.match(trigger, {
    Cron: ({ expression, zone }) =>
      Option.some(Time.EpochMillis.make(Cron.next(Cron.parseUnsafe(expression, zone), after).getTime())),
    Every: ({ minutes }) => Option.some(Time.EpochMillis.make(after + minutes * 60_000)),
    Signals: () => Option.none()
  })

export const inZone = (trigger: Trigger, zone: Option.Option<Zone>): Trigger =>
  Trigger.match(trigger, {
    Cron: (cron) =>
      Trigger.cases.Cron.make({ expression: cron.expression, zone: cron.zone ?? Option.getOrUndefined(zone) }),
    Every: (every) => every,
    Signals: (signals) => signals
  })

export const Plan = Schema.TaggedUnion({
  Run: {},
  Wait: { until: Time.EpochMillis },
  Idle: {}
})

export type Plan = typeof Plan.Type

export const plan = (trigger: Trigger, since: Time.EpochMillis, now: Time.EpochMillis): Plan => {
  return Option.match(nextAfter(trigger, since), {
    onNone: () => Plan.cases.Idle.make({}),
    onSome: (next) => next <= now ? Plan.cases.Run.make({}) : Plan.cases.Wait.make({ until: next })
  })
}
