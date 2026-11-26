import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Settings } from "eld"
import secret from "../fixtures/SecretExtension.ts"

describe("Extension.redact", () => {
  it.effect("blanks every value the extension's schema says is secret, and keeps the rest as written", () =>
    Effect.gen(function*() {
      const written = {
        password: "hunter2",
        people: [{ name: "Jeffrey", token: "abc123" }],
        home: "+15551234567",
        note: "a key the schema doesn't know"
      }

      expect(yield* secret.redact(Settings.ExtensionConfig.make(written))).toEqual({
        password: "<redacted>",
        people: [{ name: "Jeffrey", token: "<redacted>" }],
        home: "+15551234567",
        note: "a key the schema doesn't know"
      })
    }))

  it.effect("refuses a config it can't read, rather than backing it up unredacted", () =>
    Effect.gen(function*() {
      const error = yield* secret.redact(Settings.ExtensionConfig.make({ home: 1 })).pipe(Effect.flip)

      expect(error.message).toContain("secret")
    }))
})
