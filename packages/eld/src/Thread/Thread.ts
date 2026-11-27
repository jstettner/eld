import { Schema } from "effect"
import * as Time from "../Time.ts"

export const Name = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9+._@-]{1,128}$/)).pipe(Schema.brand("ThreadName"))

export type Name = typeof Name.Type

export const nameOf = (raw: string): Name => Name.make(raw.replace(/[^A-Za-z0-9+._@-]/g, "_").slice(0, 128) || "_")

export const Text = Schema.NonEmptyString.pipe(Schema.brand("TurnText"))

export type Text = typeof Text.Type

export const Reply = Schema.String.pipe(Schema.brand("Reply"))

export type Reply = typeof Reply.Type

export const Note = Schema.Struct({ at: Time.EpochMillis, text: Text }).annotate({ identifier: "ThreadNote" })

export type Note = typeof Note.Type

export const Steered = Schema.Boolean.pipe(Schema.brand("Steered"))

export type Steered = typeof Steered.Type
