import { describe, expect, it } from "@effect/vitest"
import { Redacted, Schema } from "effect"
import * as Config from "../src/Config.ts"

const decode = Schema.decodeUnknownSync(Config.Config)

describe("Config", () => {
  it("fills in BlueBubbles' local address and eld's port, and hides the password", () => {
    const config = decode({ password: "s3cret", allow: ["+15551234567"], home: "+15551234567" })

    expect(config.server).toBe("http://127.0.0.1:1234")
    expect(config.port).toBe(8645)
    expect(Redacted.value(config.password)).toBe("s3cret")
    expect(String(config.password)).not.toContain("s3cret")
    expect(config.shortcut).toBeUndefined()
    expect(config.trace).toBe(false)
  })

  it("enables tool traces when asked", () => {
    const config = decode({ password: "s3cret", allow: ["+15551234567"], home: "+15551234567", trace: true })

    expect(config.trace).toBe(true)
  })

  it("takes the shortcut that sends texts, and refuses an empty one", () => {
    const base = { password: "s3cret", allow: ["+15551234567"], home: "+15551234567" }

    expect(decode({ ...base, shortcut: "send a text" }).shortcut).toBe("send a text")
    expect(() => decode({ ...base, shortcut: "" })).toThrow()
  })

  it("refuses a home that isn't on the allowlist", () => {
    expect(() => decode({ password: "s3cret", allow: ["+15551234567"], home: "+15550000000" })).toThrow()
  })

  it("refuses an empty allowlist", () => {
    expect(() => decode({ password: "s3cret", allow: [], home: "+15551234567" })).toThrow()
  })
})
