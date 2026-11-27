import { describe, expect, it } from "@effect/vitest"
import { Option } from "effect"
import { Time } from "eld"
import * as Idle from "eld/Thread/Idle"

const hour = (n: number) => Time.EpochMillis.make(n * 3_600_000)

const tenHours = Time.Minutes.make(600)

describe("Idle.due", () => {
  it("compacts once the conversation has been quiet long enough", () => {
    expect(Idle.due(hour(0), Option.none(), tenHours, hour(9))).toBe(false)
    expect(Idle.due(hour(0), Option.none(), tenHours, hour(10))).toBe(true)
  })

  it("doesn't compact again until there's been conversation since", () => {
    expect(Idle.due(hour(0), Option.some(hour(10)), tenHours, hour(30))).toBe(false)
    expect(Idle.due(hour(12), Option.some(hour(10)), tenHours, hour(30))).toBe(true)
  })
})
