import { describe, expect, it } from "@effect/vitest"
import { Settings } from "eld"
import * as Builtins from "eld/Builtins"

describe("Builtins.extensions", () => {
  it("loads hidden eld-codemode by default and adds eld-tool-search and eld-mcp only when mcp is enabled", () => {
    expect(Builtins.extensions({ extensions: [], skills: [] })).toMatchObject([
      { name: "eld-codemode", hidden: true }
    ])

    expect(Builtins.extensions({ extensions: [], skills: [], mcp: Settings.Mcp.make(true) })).toMatchObject([
      { name: "eld-codemode", hidden: true },
      { name: "eld-tool-search", hidden: true },
      { name: "eld-mcp", hidden: true }
    ])
  })
})
