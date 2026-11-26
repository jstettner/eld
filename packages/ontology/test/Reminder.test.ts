import { describe, expect, it } from "@effect/vitest"
import { Option } from "effect"
import { Time } from "eld"
import * as Overview from "../src/Overview.ts"
import * as Reminder from "../src/Reminder.ts"

const task = (text: string): Overview.Note => ({
  path: Overview.NotePath.make("tasks/Decide on the hire.md"),
  text: Overview.NoteText.make(`# Decide on the hire\n\nTags: [[hiring]]\nStatus: open\n${text}\n`)
})

const reminder = (path: string, iso: string): Reminder.Reminder => ({
  path: Overview.NotePath.make(path),
  at: Time.EpochMillis.make(Date.parse(iso))
})

const at = (iso: string) => Time.EpochMillis.make(Date.parse(iso))

describe("Reminder.parse", () => {
  it("reads a reminder with an offset", () => {
    expect(Reminder.parse(task("Remind: 2026-11-27T09:00:00-05:00"))).toEqual(
      Option.some(reminder("tasks/Decide on the hire.md", "2026-11-27T14:00:00Z"))
    )
  })

  it.each([
    ["a blank field", "Remind:"],
    ["a date without a time", "Remind: 2026-11-27"],
    ["a time without an offset", "Remind: 2026-11-27T09:00:00"],
    ["prose", "Remind: after the meeting"],
    ["no field", ""]
  ])("has none for %s", (_, line) => {
    expect(Reminder.parse(task(line))).toEqual(Option.none())
  })
})

describe("Reminder.sync", () => {
  const now = at("2026-11-26T12:00:00Z")
  const a = reminder("tasks/a.md", "2026-11-27T09:00:00Z")
  const b = reminder("tasks/b.md", "2026-11-28T09:00:00Z")

  it("emits every reminder it hasn't emitted at that time", () => {
    const emitted = Reminder.sync(Option.some({}), [a, b], now)

    expect(emitted.emit).toEqual([a, b])
    expect(emitted.cancel).toEqual([])
  })

  it("doesn't fire a reminder again when it's unchanged", () => {
    const first = Reminder.sync(Option.some({}), [a], now)

    expect(Reminder.sync(Option.some(first.emitted), [a], now).emit).toEqual([])
  })

  it("emits a moved reminder again", () => {
    const first = Reminder.sync(Option.some({}), [a], now)
    const moved = reminder("tasks/a.md", "2026-11-27T15:00:00Z")

    expect(Reminder.sync(Option.some(first.emitted), [moved], now).emit).toEqual([moved])
  })

  it("cancels a reminder that was cleared", () => {
    const first = Reminder.sync(Option.some({}), [a, b], now)
    const second = Reminder.sync(Option.some(first.emitted), [b], now)

    expect(second.cancel).toEqual([a.path])
    expect(second.emit).toEqual([])
  })

  it("on its first sync, leaves past reminders alone and emits future ones", () => {
    const past = reminder("tasks/old.md", "2026-11-01T09:00:00Z")

    expect(Reminder.sync(Option.none(), [past, a], now).emit).toEqual([a])
  })
})
