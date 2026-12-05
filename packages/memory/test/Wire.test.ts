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

  it("refuses an unknown or group target on personal calls", () => {
    expect(Result.isFailure(operationsOf({ target: "notes", operations: [] }))).toBe(true)
    expect(Result.isFailure(operationsOf({ target: "group", operations: [] }))).toBe(true)
  })

  it("decodes group calls without a target", () => {
    const result = Result.flatMap(
      Result.mapError(
        Wire.decodeGroupCall({
          operations: [
            { action: "add", content: "  group convention  " },
            { action: "remove", old_text: "stale" }
          ]
        }),
        String
      ),
      Wire.operations
    )

    expect(Result.getOrThrow(result).map((operation) => operation._tag)).toEqual(["Add", "Remove"])
  })

  it("refuses excess properties like target on group calls", () => {
    expect(Result.isFailure(Wire.decodeGroupCall({ target: "user", operations: [] }))).toBe(true)
  })
})
