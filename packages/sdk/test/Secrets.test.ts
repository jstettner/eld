import { describe, expect, it } from "@effect/vitest"
import { Redacted, Result } from "effect"
import * as Secrets from "../src/Secrets/Secrets.ts"

describe("Secrets.resolveJson", () => {
  const token = Secrets.Name.make("api-token")
  const vault: Secrets.Secrets = { [token]: Redacted.make("hunter2") }

  it("parses JSON and resolves secret references", () => {
    const result = Secrets.resolveJson(JSON.stringify({ auth: { secret: token }, other: 1 }), vault)

    expect(result).toEqual(Result.succeed({ auth: "hunter2", other: 1 }))
  })

  it("reports invalid JSON and missing secrets separately", () => {
    const invalid = Secrets.resolveJson("{", vault)
    const missing = Secrets.resolveJson(JSON.stringify({ auth: { secret: "missing-token" } }), vault)

    expect(Result.isFailure(invalid) && invalid.failure._tag).toBe("InvalidJson")
    expect(missing).toEqual(
      Result.fail(Secrets.ResolveFailure.cases.MissingSecrets.make({ names: [Secrets.Name.make("missing-token")] }))
    )
  })
})
