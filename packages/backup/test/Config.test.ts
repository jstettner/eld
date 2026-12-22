import { describe, expect, it } from "@effect/vitest"
import { Result, Schema } from "effect"
import * as Config from "../src/Config.ts"

const decode = Schema.decodeUnknownResult(Config.Config)

describe("Config", () => {
  it("accepts relative paths within the account home in include", () => {
    const parsed = decode({
      to: "/remote.git",
      include: [".pi/agent/web-search.json", ".config/tool", "notes.txt"]
    })

    expect(Result.isSuccess(parsed)).toBe(true)

    if (Result.isSuccess(parsed)) {
      expect(parsed.success.include).toEqual([".pi/agent/web-search.json", ".config/tool", "notes.txt"])
    }
  })

  it("rejects include paths that escape or fall outside the account home", () => {
    for (
      const bad of [
        "",
        "/",
        "/etc/passwd",
        "~",
        "~/.pi/agent/web-search.json",
        ".",
        "..",
        "../secret.json",
        ".pi/../secret.json",
        "./web-search.json",
        ".pi/agent/",
        ".pi//agent/web-search.json",
        ".pi\\agent\\web-search.json"
      ]
    ) {
      expect(Result.isFailure(decode({ to: "/remote.git", include: [bad] }))).toBe(true)
    }
  })
})
