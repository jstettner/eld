import { describe, expect, it } from "@effect/vitest"
import { Option } from "effect"
import * as Repeats from "eld/Environment/Repeats"

const search = Repeats.keyOf("bash", Repeats.Arguments.make(`{"command":"rg -i pr tasks/"}`))

const other = Repeats.keyOf("bash", Repeats.Arguments.make(`{"command":"rg -i review tasks/"}`))

const call = (key: Repeats.CallKey, output: string): Repeats.Call => ({ key, result: Repeats.digestOf(output) })

describe("Repeats.repeated", () => {
  it("lets a call run twice", () => {
    expect(Repeats.repeated([], search)).toEqual(Option.none())
    expect(Repeats.repeated([call(search, "a")], search)).toEqual(Option.none())
  })

  it("refuses a third identical call whose result hasn't changed", () => {
    expect(Option.isSome(Repeats.repeated([call(search, "a"), call(other, "b"), call(search, "a")], search))).toBe(true)
  })

  it("lets a call run again when its result changed, as a poll does", () => {
    expect(Repeats.repeated([call(search, "a"), call(search, "b")], search)).toEqual(Option.none())
  })

  it("counts only the same tool with the same arguments", () => {
    expect(Repeats.repeated([call(other, "a"), call(other, "a")], search)).toEqual(Option.none())
    expect(Repeats.keyOf("read", Repeats.Arguments.make(`{"command":"rg -i pr tasks/"}`))).not.toBe(search)
  })
})
