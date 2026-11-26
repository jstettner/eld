import { Schema } from "effect"

export const Kind = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/)).pipe(
  Schema.brand("SignalKind")
)

export type Kind = typeof Kind.Type
