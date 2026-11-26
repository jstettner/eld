import { describe, expect, it } from "@effect/vitest"
import { Redacted, Result } from "effect"
import * as Secrets from "eld/Secrets/Secrets"

const saved: Secrets.Secrets = {
  [Secrets.Name.make("backup-token")]: Redacted.make("github_pat_123"),
  [Secrets.Name.make("password")]: Redacted.make("hunter2")
}

describe("Secrets.resolve", () => {
  it("fills in every reference, however deep, and leaves everything else as written", () => {
    const written = {
      backup: { to: "https://example.com/backup.git", token: { secret: "backup-token" } },
      listeners: [{ config: { password: { secret: "password" }, allow: ["+15551234567"] } }],
      zone: "America/New_York"
    }

    expect(Secrets.resolve(written, saved)).toEqual(Result.succeed({
      backup: { to: "https://example.com/backup.git", token: "github_pat_123" },
      listeners: [{ config: { password: "hunter2", allow: ["+15551234567"] } }],
      zone: "America/New_York"
    }))
  })

  it("names each secret that isn't saved, once", () => {
    const written = { a: { secret: "missing" }, b: [{ secret: "missing" }], c: { secret: "also-missing" } }

    expect(Secrets.resolve(written, saved)).toEqual(Result.fail(["missing", "also-missing"]))
  })

  it("treats only an object with nothing but `secret` as a reference", () => {
    const written = { note: { secret: "password", why: "an object that happens to have the key" } }

    expect(Secrets.resolve(written, saved)).toEqual(Result.succeed(written))
  })
})
