import { Option } from "effect"
import type * as Time from "../Time.ts"

export const due = (
  lastActivity: Time.EpochMillis,
  lastCompaction: Option.Option<Time.EpochMillis>,
  idle: Time.Minutes,
  now: Time.EpochMillis
): boolean =>
  now - lastActivity >= idle * 60_000 && Option.match(lastCompaction, {
    onNone: () => true,
    onSome: (at) => lastActivity > at
  })
