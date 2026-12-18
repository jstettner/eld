import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"
import { fileURLToPath } from "node:url"
import * as Helper from "../src/Helper.ts"
import * as Wire from "../src/Wire.ts"

const codecSwift = fileURLToPath(new URL("../swift/Codec.swift", import.meta.url))

const driverSwift = fileURLToPath(new URL("./ContractDriver.swift", import.meta.url))

describe.skipIf(process.platform !== "darwin")("Swift ↔ TypeScript Wire contract", () => {
  it.live(
    "round-trips every Wire schema and verifies Swift date, priority, and patch codecs",
    () =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "eld-reminders-contract-" })
        const bin = path.join(tmp, "contract-driver")
        const inputFile = path.join(tmp, "input.json")

        const compiled = yield* Helper.exec(
          "swiftc",
          ["-swift-version", "6", "-o", bin, codecSwift, driverSwift],
          "2 minutes"
        )

        expect(compiled.stderr).toBe("")
        expect(compiled.exitCode).toBe(0)

        const listQuery = yield* Schema.encodeEffect(Wire.ListQuery)({
          list: Wire.ListName.make("Today"),
          includeCompleted: Wire.IncludeCompleted.make(true)
        })

        const newReminder = yield* Schema.encodeEffect(Wire.NewReminder)({
          list: Wire.ListName.make("Today"),
          title: Wire.Title.make("Renew passport"),
          notes: Wire.Notes.make("Bring old passport"),
          url: Wire.Url.make("https://example.com/passport"),
          due: Wire.Due.make("2026-12-20T14:30:00-05:00"),
          priority: "high"
        })

        const patch = yield* Schema.encodeEffect(Wire.ReminderPatch)({
          list: Wire.ListName.make("Today"),
          id: Wire.ReminderId.make("EK-1"),
          title: Wire.Title.make("Updated title"),
          notes: null,
          due: Wire.Due.make("2026-12-21"),
          priority: "medium"
        })

        const completionChange = yield* Schema.encodeEffect(Wire.CompletionChange)({
          list: Wire.ListName.make("Today"),
          id: Wire.ReminderId.make("EK-1"),
          completed: Wire.Completed.make(true)
        })

        const target = yield* Schema.encodeEffect(Wire.ReminderTarget)({
          list: Wire.ListName.make("Today"),
          id: Wire.ReminderId.make("EK-1")
        })

        yield* fs.writeFileString(
          inputFile,
          JSON.stringify({
            listQuery,
            newReminder,
            patch,
            completionChange,
            target,
            dueDates: ["2026-12-18", "2026-12-18T14:30:00-05:00", "2026-12-18T14:30Z"],
            badDueDates: ["2026-02-30", "not-a-date", "2026-12-18T99:00:00Z"],
            priorities: ["none", "low", "medium", "high"]
          })
        )

        const result = yield* Helper.exec(bin, [inputFile], "30 seconds")

        expect(result.stderr).toBe("")
        expect(result.exitCode).toBe(0)

        const out = JSON.parse(result.stdout)

        expect(out.listQuery).toEqual(listQuery)
        expect(out.newReminder).toEqual(newReminder)
        expect(out.completionChange).toEqual(completionChange)
        expect(out.target).toEqual(target)
        expect(out.patch).toEqual({
          list: "Today",
          id: "EK-1",
          title: "Updated title",
          notes: "clear",
          url: "absent",
          due: "set:2026-12-21",
          priority: "medium"
        })

        expect(yield* Schema.decodeUnknownEffect(Wire.Authorization)(out.authorization)).toEqual({
          status: "fullAccess",
          granted: true
        })
        expect(yield* Schema.decodeUnknownEffect(Wire.Lists)(out.lists)).toEqual({ lists: ["Today", "Groceries"] })
        expect((yield* Schema.decodeUnknownEffect(Wire.Reminder)(out.reminderFull)).id).toBe("EK-1")
        expect((yield* Schema.decodeUnknownEffect(Wire.Reminder)(out.reminderMinimal)).id).toBe("EK-2")
        expect((yield* Schema.decodeUnknownEffect(Wire.Listing)(out.listing)).reminders).toHaveLength(2)
        expect(yield* Schema.decodeUnknownEffect(Wire.Removed)(out.removed)).toEqual({ id: "EK-1" })
        expect(yield* Schema.decodeUnknownEffect(Wire.HelperFailure)(out.failure)).toEqual({
          code: "list_not_found",
          detail: "missing"
        })

        expect(out.dueChecks[0]).toEqual({ input: "2026-12-18", formatted: "2026-12-18", hasTime: false })
        expect(out.dueChecks[1].hasTime).toBe(true)
        expect(yield* Schema.decodeUnknownEffect(Wire.Due)(out.dueChecks[1].formatted)).toBe(out.dueChecks[1].formatted)
        expect(out.dueChecks[2].hasTime).toBe(true)
        expect(yield* Schema.decodeUnknownEffect(Wire.Due)(out.dueChecks[2].formatted)).toBe(out.dueChecks[2].formatted)
        expect(out.badDueErrors).toEqual(["invalid due date", "invalid due date", "invalid due timestamp"])
        expect(out.priorityChecks).toEqual([
          { input: "none", eventKit: 0, roundTripped: "none" },
          { input: "low", eventKit: 9, roundTripped: "low" },
          { input: "medium", eventKit: 5, roundTripped: "medium" },
          { input: "high", eventKit: 1, roundTripped: "high" }
        ])
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    120_000
  )
})
