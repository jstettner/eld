import { Schema } from "effect"
import * as Settings from "../Settings/Settings.ts"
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

export const CallId = Schema.NonEmptyString.pipe(Schema.brand("ToolCallId"))

export type CallId = typeof CallId.Type

export const ToolInput = Schema.Unknown.pipe(Schema.brand("ToolInput"))

export type ToolInput = typeof ToolInput.Type

export const ToolOk = Schema.Boolean.pipe(Schema.brand("ToolOk"))

export type ToolOk = typeof ToolOk.Type

export const TurnEvent = Schema.TaggedUnion({
  ToolStarted: { id: CallId, tool: Settings.ToolName, input: ToolInput },
  ToolEnded: { id: CallId, tool: Settings.ToolName, ok: ToolOk }
}).annotate({ identifier: "ThreadTurnEvent" })

export type TurnEvent = typeof TurnEvent.Type

export type TurnObserver = (event: TurnEvent) => void
