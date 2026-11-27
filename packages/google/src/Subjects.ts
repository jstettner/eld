import * as Signal from "eld/Signal/Signal"
import type * as Wire from "./Wire.ts"

export const mail = (id: Wire.MessageId): Signal.Subject => Signal.Subject.make(`gmail:${id}`)

export const event = (id: Wire.EventId): Signal.Subject => Signal.Subject.make(`gcal:${id}`)
