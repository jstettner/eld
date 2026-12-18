import * as Signal from "eld/Signal/Signal"
import type * as Wire from "./Wire.ts"

export const reminder = (id: Wire.ReminderId): Signal.Subject => Signal.Subject.make(`apple-reminders:${id}`)
