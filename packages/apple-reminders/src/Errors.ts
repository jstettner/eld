import { Match, Schema } from "effect"
import { File } from "eld/Paths"
import { ExitCode } from "eld/Process"
import * as Wire from "./Wire.ts"

export const Detail = Schema.String.pipe(Schema.brand("AppleRemindersDetail"))

export type Detail = typeof Detail.Type

const Step = Schema.Literals(["spawn", "run", "output", "build"])

export class NotConfigured extends Schema.TaggedError<NotConfigured>()("NotConfigured", {}) {
  override get message(): string {
    return "packages.apple-reminders.config is missing from eld.json"
  }
}

export class NotBuilt extends Schema.TaggedError<NotBuilt>()("NotBuilt", { helper: File }) {
  override get message(): string {
    return `helper not found at ${this.helper}; run eld-apple-reminders build`
  }
}

export class PermissionDenied extends Schema.TaggedError<PermissionDenied>()("PermissionDenied", {}) {
  override get message(): string {
    return "macOS Reminders access is not granted; run eld-apple-reminders authorize or allow EldAppleReminders.app in System Settings → Privacy & Security → Reminders"
  }
}

export class ListNotFound extends Schema.TaggedError<ListNotFound>()("ListNotFound", { list: Wire.ListName }) {
  override get message(): string {
    return `Reminders list "${this.list}" was not found`
  }
}

export class ListNotAllowed extends Schema.TaggedError<ListNotAllowed>()("ListNotAllowed", { list: Wire.ListName }) {
  override get message(): string {
    return `Reminders list "${this.list}" is not allowed by packages.apple-reminders.config.lists`
  }
}

export class ReminderNotFound extends Schema.TaggedError<ReminderNotFound>()("ReminderNotFound", {
  id: Wire.ReminderId
}) {
  override get message(): string {
    return `reminder ${this.id} was not found`
  }
}

export class InvalidInput extends Schema.TaggedError<InvalidInput>()("InvalidInput", { detail: Detail }) {
  override get message(): string {
    return `invalid input: ${this.detail}`
  }
}

export class TimedOut extends Schema.TaggedError<TimedOut>()("TimedOut", {}) {
  override get message(): string {
    return "helper timed out"
  }
}

export class HelperFailed extends Schema.TaggedError<HelperFailed>()("HelperFailed", {
  step: Step,
  exitCode: Schema.optional(ExitCode),
  cause: Schema.optional(Schema.Defect())
}) {
  override get message(): string {
    return Match.value(this.step).pipe(
      Match.when("spawn", () => "helper couldn't be run"),
      Match.when("output", () => "helper returned unreadable output"),
      Match.when("run", () => `helper failed (exit code ${this.exitCode ?? 1})`),
      Match.when("build", () => `couldn't build helper (exit code ${this.exitCode ?? 1})`),
      Match.exhaustive
    )
  }
}

export const Reason = Schema.Union([
  NotConfigured,
  NotBuilt,
  PermissionDenied,
  ListNotFound,
  ListNotAllowed,
  ReminderNotFound,
  InvalidInput,
  TimedOut,
  HelperFailed
])

export type Reason = typeof Reason.Type

export class AppleRemindersError extends Schema.TaggedError<AppleRemindersError>()("AppleRemindersError", {
  reason: Reason
}) {
  override get message(): string {
    return `apple-reminders: ${this.reason.message}`
  }
}

export const fail = (reason: Reason): AppleRemindersError => new AppleRemindersError({ reason })
