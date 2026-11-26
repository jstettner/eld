import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Option, Redacted } from "effect"
import { Time } from "eld"
import * as Auth from "../src/Auth.ts"
import { account, fakeGoogle, google, signedIn, token } from "./fake.ts"

const signIn = (secrets: Record<string, string>, status = 200) =>
  Effect.gen(function*() {
    const fake = yield* fakeGoogle(() => (status === 200 ? token : { status, body: { error: "invalid_grant" } }))
    const home = yield* account(secrets)

    return yield* Effect.gen(function*() {
      const auth = yield* Auth.Auth
      const first = yield* auth.token
      const second = yield* auth.token

      return {
        tokens: [Redacted.value(first), Redacted.value(second)],
        refreshes: fake.seen.length,
        sent: fake.seen[0]?.body ?? ""
      }
    }).pipe(Effect.provide(google(fake.url, home)))
  })

describe("Auth", () => {
  it.live("refreshes once with the saved secrets and reuses the token", () =>
    Effect.gen(function*() {
      const { tokens, refreshes, sent } = yield* signIn(signedIn)

      expect(tokens).toEqual(["access", "access"])
      expect(refreshes).toBe(1)
      expect(new URLSearchParams(sent).get("refresh_token")).toBe("refresh")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("names the secret the person still has to set", () =>
    Effect.gen(function*() {
      const error = yield* signIn({ "google-client-id": "client" }).pipe(Effect.flip)

      expect(error.message).toContain("eld secret set google-client-secret")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("says when Google refuses the refresh token", () =>
    Effect.gen(function*() {
      const error = yield* signIn(signedIn, 400).pipe(Effect.flip)

      expect(error.message).toContain("authorize bot@example.com again")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it("treats a token within a minute of expiring as stale", () => {
    const held = Option.some({ token: Redacted.make("t"), until: Time.EpochMillis.make(100_000) })

    expect(Option.isSome(Auth.fresh(held, Time.EpochMillis.make(30_000)))).toBe(true)
    expect(Option.isSome(Auth.fresh(held, Time.EpochMillis.make(50_000)))).toBe(false)
  })
})
