import { describe, expect, it } from "@effect/vitest"
import { Redacted, Result, Schema } from "effect"
import * as Redaction from "../src/Redaction.ts"

const parseJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))

const Secret = Schema.String.pipe(Schema.brand("TestSecret"))

const Config = Schema.Struct({ token: Schema.RedactedFromValue(Secret) })

describe("Redaction", () => {
  it("redacts a JSON string while preserving unknown keys and secret references", () => {
    const written = JSON.stringify({
      token: "hunter2",
      ref: { secret: "saved-token" },
      extra: { nested: 1 }
    })

    const decoded = { token: Redacted.make("hunter2"), ref: Redacted.make("hunter2") }
    const result = Redaction.redactJson(written, decoded)

    expect(Result.map(result, parseJson)).toEqual(
      Result.succeed({
        token: "<redacted>",
        ref: { secret: "saved-token" },
        extra: { nested: 1 }
      })
    )
  })

  it("decodes with a schema before redacting and fails on invalid JSON or schema mismatch", () => {
    const decode = Schema.decodeUnknownResult(Config)
    const ok = Redaction.redactJsonWith(JSON.stringify({ token: "hunter2", kept: true }), decode)
    const badJson = Redaction.redactJsonWith("{", decode)
    const badSchema = Redaction.redactJsonWith(JSON.stringify({ token: 123 }), decode)

    expect(Result.map(ok, parseJson)).toEqual(Result.succeed({ token: "<redacted>", kept: true }))
    expect(Result.isFailure(badJson)).toBe(true)
    expect(Result.isFailure(badSchema)).toBe(true)
  })
})
