import { describe, expect, it } from "@effect/vitest"
import { Result, Schema } from "effect"
import * as Wire from "../src/Wire.ts"

describe("Wire", () => {
  it.each(["2026-12-17", "2026-12-17T09:30Z", "2026-12-17T09:30:00-05:00", "2026-12-17T14:05:30+02:00"])(
    "accepts due %s",
    (input) => {
      expect(Schema.decodeSync(Wire.Due)(input)).toBe(input)
    }
  )

  it.each(["", "2026/12/17", "2026-12-17T09:30:00", "2026-12-17 09:30:00Z", "tomorrow"])(
    "rejects malformed due %s",
    (input) => {
      expect(Result.isFailure(Schema.decodeResult(Wire.Due)(input))).toBe(true)
    }
  )

  it("distinguishes null and omitted fields on Reminder and ReminderPatch", () => {
    const reminder = Schema.decodeSync(Wire.Reminder)({
      id: "rem-1",
      list: "Today",
      title: "Submit taxes",
      notes: null,
      due: "2026-12-18",
      priority: "high",
      completed: false
    })

    expect(reminder.notes).toBeNull()
    expect(Object.hasOwn(reminder, "url")).toBe(false)

    const patch = Schema.decodeSync(Wire.ReminderPatch)({
      list: "Today",
      id: "rem-1",
      notes: null,
      due: "2026-12-19"
    })

    expect(patch.notes).toBeNull()
    expect(patch.due).toBe("2026-12-19")
    expect(patch.url).toBeUndefined()
  })

  it("rejects unknown priority and failure codes", () => {
    expect(
      Result.isFailure(
        Schema.decodeUnknownResult(Wire.NewReminder)({ list: "Today", title: "x", priority: "urgent" })
      )
    ).toBe(true)
    expect(
      Result.isFailure(Schema.decodeUnknownResult(Wire.HelperFailure)({ code: "unknown_error" }))
    ).toBe(true)
  })
})
