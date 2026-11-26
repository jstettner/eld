import { Cron, DateTime, Option, Result, Schema } from "effect"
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
  Every: { minutes: Time.Minutes }
}).annotate({ identifier: "Trigger" })

export type Trigger = typeof Trigger.Type

export const nextAfter = (trigger: Trigger, after: Time.EpochMillis): Time.EpochMillis =>
  Trigger.match(trigger, {
    Cron: ({ expression, zone }) =>
      Time.EpochMillis.make(Cron.next(Cron.parseUnsafe(expression, zone), after).getTime()),
    Every: ({ minutes }) => Time.EpochMillis.make(after + minutes * 60_000)
  })

export const inZone = (trigger: Trigger, zone: Option.Option<Zone>): Trigger =>
  Trigger.match(trigger, {
    Cron: (cron) =>
      Trigger.cases.Cron.make({ expression: cron.expression, zone: cron.zone ?? Option.getOrUndefined(zone) }),
    Every: (every) => every
  })

export const Plan = Schema.TaggedUnion({
  Run: {},
  Wait: { until: Time.EpochMillis }
})

export type Plan = typeof Plan.Type

export const plan = (trigger: Trigger, since: Time.EpochMillis, now: Time.EpochMillis): Plan => {
  const next = nextAfter(trigger, since)

  return next <= now ? Plan.cases.Run.make({}) : Plan.cases.Wait.make({ until: next })
}
