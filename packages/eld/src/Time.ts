import type * as Time from "@eld/sdk/Time"
import { DateTime, Option, Schema } from "effect"

export * from "@eld/sdk/Time"

export const Zone = Schema.String.check(
  Schema.makeFilter((zone) => Option.isSome(DateTime.zoneMakeNamed(zone)) || "an IANA time zone")
).pipe(Schema.brand("Zone"))

export type Zone = typeof Zone.Type

export const resolveZone = (zone: Option.Option<Zone>): DateTime.TimeZone =>
  Option.getOrElse(Option.flatMap(zone, DateTime.zoneMakeNamed), () => DateTime.zoneMakeLocal())

export const format = (at: Time.EpochMillis, zone: DateTime.TimeZone): string =>
  Option.match(DateTime.make(at), {
    onNone: () => new Date(at).toISOString(),
    onSome: (utc) =>
      DateTime.format(DateTime.setZone(utc, zone), {
        weekday: "short",
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
        locale: "en-US"
      })
  })
