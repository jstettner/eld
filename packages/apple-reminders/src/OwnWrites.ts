import { Schema } from "effect"
import * as OwnWrites from "eld/OwnWrites"
import * as Wire from "./Wire.ts"

export const Action = Schema.Literals(["added", "updated", "completed"])

export type Action = typeof Action.Type

const store = OwnWrites.make({ id: Wire.ReminderId, action: Action })

export const { all, record, recordAround, Write } = store

export type Write = typeof Write.Type
