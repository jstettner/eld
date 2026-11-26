import { describe, expect, it } from "@effect/vitest"
import { Result, Schema } from "effect"
import * as Wire from "../src/Wire.ts"

const decode = Schema.decodeUnknownResult(Wire.Call)

const operationsOf = (input: unknown) => Result.flatMap(Result.mapError(decode(input), String), Wire.operations)

describe("Wire", () => {
  it("turns the tool's operations into memory operations", () => {
    const result = operationsOf({
      target: "user",
      operations: [
        { action: "add", content: "  Jack prefers lowercase  " },
        { action: "patch", old_text: "CTO", content: "CEO" },
        { action: "remove", old_text: "stale" }
      ]
    })

    expect(Result.getOrThrow(result).map((operation) => operation._tag)).toEqual(["Add", "Patch", "Remove"])
  })

  it("trims an added entry", () => {
    const [operation] = Result.getOrThrow(
      operationsOf({ target: "memory", operations: [{ action: "add", content: " x " }] })
    )

    expect(operation).toMatchObject({ content: "x" })
  })

  it.each([
    ["an add without content", { action: "add" }],
    ["an add of only whitespace", { action: "add", content: "  " }],
    ["a remove without old_text", { action: "remove" }],
    ["an unknown action", { action: "replace", content: "x" }]
  ])("refuses %s", (_, change) => {
    expect(Result.isFailure(operationsOf({ target: "memory", operations: [change] }))).toBe(true)
  })

  it("refuses an unknown target", () => {
    expect(Result.isFailure(operationsOf({ target: "notes", operations: [] }))).toBe(true)
  })
})
