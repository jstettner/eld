import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem } from "effect"
import * as SignalFiles from "eld/Signal/SignalFiles"
import * as ReminderFiles from "../src/ReminderFiles.ts"
import { withVault } from "./vault.ts"

const task = (remind: string) => `# Decide on the hire\n\nStatus: open\nRemind: ${remind}\n`

const timers = SignalFiles.all().pipe(
  Effect.map((all) => all.filter((each) => each.kind === ReminderFiles.remind).map((each) => each.at))
)

describe("ReminderFiles.sync", () => {
  it.live("keeps one timer per task, moving it with Remind: and cancelling it when cleared", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const file = `${vault}/tasks/Decide on the hire.md`

        yield* ReminderFiles.sync()
        yield* fs.makeDirectory(`${vault}/tasks`)
        yield* fs.writeFileString(file, task("2099-01-01T09:00:00Z"))
        yield* ReminderFiles.sync()
        yield* ReminderFiles.sync()

        expect(yield* timers).toEqual([Date.parse("2099-01-01T09:00:00Z")])

        yield* fs.writeFileString(file, task("2099-01-02T09:00:00Z"))
        yield* ReminderFiles.sync()

        expect(yield* timers).toEqual([Date.parse("2099-01-02T09:00:00Z")])

        yield* fs.writeFileString(file, task(""))
        yield* ReminderFiles.sync()

        expect(yield* timers).toEqual([])
      })
    ))

  it.live("names the task's note as the reminder's subject", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem

        yield* ReminderFiles.sync()
        yield* fs.makeDirectory(`${vault}/tasks`)
        yield* fs.writeFileString(`${vault}/tasks/Decide on the hire.md`, task("2099-01-01T09:00:00Z"))
        yield* ReminderFiles.sync()

        expect((yield* SignalFiles.all()).map((each) => each.subject)).toEqual(["vault:tasks/Decide on the hire.md"])
      })
    ))

  it.live("doesn't fire reminders already past when it first runs", () =>
    withVault((vault) =>
      Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem

        yield* fs.makeDirectory(`${vault}/tasks`)
        yield* fs.writeFileString(`${vault}/tasks/Old.md`, task("2020-01-01T09:00:00Z"))
        yield* ReminderFiles.sync()

        expect(yield* timers).toEqual([])
      })
    ))
})
