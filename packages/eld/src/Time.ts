import { Schema } from "effect"

export const EpochMillis = Schema.Int.pipe(Schema.brand("EpochMillis"))

export type EpochMillis = typeof EpochMillis.Type

export const Minutes = Schema.Int.check(Schema.isGreaterThan(0)).pipe(Schema.brand("Minutes"))

export type Minutes = typeof Minutes.Type
