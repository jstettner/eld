import { describe, expect, it } from "@effect/vitest"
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

  it("builds a direct target from a handle", () => {
    const handle = Config.Handle.make("+15551234567")

    expect(Outbound.direct(handle)).toEqual(
      Outbound.Target.cases.Direct.make({
        chat: Wire.ChatGuid.make("any;-;+15551234567"),
        to: handle
      })
    )
  })
})
