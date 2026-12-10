import { describe, expect, it } from "@effect/vitest"
import { Redacted, Schema } from "effect"
import * as Config from "../src/Config.ts"

const decode = Schema.decodeUnknownSync(Config.Config)

describe("Config", () => {
  it("fills in BlueBubbles' local address, port, and empty group defaults, and hides the password", () => {
    const config = decode({ session: "imessage", password: "s3cret", allow: ["+15551234567"], owner: "+15551234567" })

    expect(config.session).toBe("imessage")
    expect(config.groupSession).toBeUndefined()

    expect(config.server).toBe("http://127.0.0.1:1234")
    expect(config.port).toBe(8645)
    expect(Redacted.value(config.password)).toBe("s3cret")
    expect(String(config.password)).not.toContain("s3cret")
    expect(config.trusted).toEqual([])
    expect(config.people).toEqual({})
    expect(config.shortcut).toBeUndefined()
    expect(config.trace).toBe(false)
  })

  it("decodes trusted handles and people names, normalizing handles to lowercase", () => {
    const config = decode({
      session: "imessage",
      groupSession: "imessage-group",
      password: "s3cret",
      allow: ["Ben@Example.com", "+15551234567"],
      owner: "BEN@EXAMPLE.COM",
      trusted: ["Sam@Example.com", "+15557654321"],
      people: {
        "Ben@Example.com": "Ben",
        "+15557654321": "Sam"
      }
    })

    expect(config.groupSession).toBe("imessage-group")
    expect(config.allow).toEqual(["ben@example.com", "+15551234567"])
    expect(config.owner).toBe("ben@example.com")
    expect(config.trusted).toEqual(["sam@example.com", "+15557654321"])
    expect(config.people).toEqual({ "ben@example.com": "Ben", "+15557654321": "Sam" })
  })

  it("enables tool traces when asked", () => {
    const config = decode({
      session: "imessage",
      password: "s3cret",
      allow: ["+15551234567"],
      owner: "+15551234567",
      trace: true
    })

    expect(config.trace).toBe(true)
  })

  it("takes the shortcut that sends texts, and refuses an empty one", () => {
    const base = { session: "imessage", password: "s3cret", allow: ["+15551234567"], owner: "+15551234567" }

    expect(decode({ ...base, shortcut: "send a text" }).shortcut).toBe("send a text")
    expect(() => decode({ ...base, shortcut: "" })).toThrow()
  })

  it("refuses an owner that isn't on the allowlist", () => {
    expect(() => decode({ session: "imessage", password: "s3cret", allow: ["+15551234567"], owner: "+15550000000" }))
      .toThrow(
        "`owner` must be on `allow`"
      )
  })

  it("refuses an empty allowlist", () => {
    expect(() => decode({ session: "imessage", password: "s3cret", allow: [], owner: "+15551234567" })).toThrow()
  })

  it("refuses empty person names and invalid trusted handles, and ignores non-handle keys in people", () => {
    const base = { session: "imessage", password: "s3cret", allow: ["+15551234567"], owner: "+15551234567" }

    expect(() => decode({ ...base, trusted: ["not-a-handle"] })).toThrow()
    expect(() => decode({ ...base, people: { "+15551234567": "" } })).toThrow()
    expect(decode({ ...base, people: { "not-a-handle": "Bob", "+15551234567": "Alex" } }).people).toEqual({
      "+15551234567": "Alex"
    })
  })
})
