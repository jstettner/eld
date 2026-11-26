import { describe, expect, it } from "@effect/vitest"
import { Option } from "effect"
import * as Config from "../src/Config.ts"
import * as Outbound from "../src/Outbound.ts"
import * as Wire from "../src/Wire.ts"

describe("Outbound", () => {
  it("sends plain text, without markdown", () => {
    expect(Outbound.parts("## Plan\n**bold** and *soft* and `code`, see [docs](https://example.com)")).toEqual([
      "Plan\nbold and soft and code, see docs (https://example.com)"
    ])
  })

  it("splits a long reply at a line or word break, losing nothing", () => {
    const long = Array.from({ length: 600 }, (_, index) => `word${index}`).join(" ")
    const parts = Outbound.parts(long)

    expect(parts.length).toBeGreaterThan(1)
    expect(parts.every((part) => part.length <= 2000)).toBe(true)
    expect(parts.join(" ")).toBe(long)
  })

  it("sends nothing for an empty reply", () => {
    expect(Outbound.parts("  ")).toEqual([])
  })

  it("addresses a direct chat by handle", () => {
    expect(Outbound.direct(Config.Handle.make("+15551234567"))).toBe("any;-;+15551234567")
  })

  it("finds the person in a direct chat, by the handle the allowlist uses", () => {
    expect(Outbound.handleOf(Wire.ChatGuid.make("iMessage;-;Jeffrey@Example.com"))).toEqual(
      Option.some("jeffrey@example.com")
    )
    expect(Outbound.handleOf(Outbound.direct(Config.Handle.make("+15551234567")))).toEqual(Option.some("+15551234567"))
  })

  it("finds no one person in a group chat", () => {
    expect(Outbound.handleOf(Wire.ChatGuid.make("iMessage;+;chat123456"))).toEqual(Option.none())
  })
})
