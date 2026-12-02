import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { DateTime, Effect, Layer } from "effect"
import { Command } from "effect/cli"
import { google as cli } from "../src/Cli.ts"
import { account, type Answer, fakeGoogle, google, signedIn, token } from "./fake.ts"

const runCli = (answer: Answer, args: ReadonlyArray<string>) =>
  Effect.gen(function*() {
    const fake = yield* fakeGoogle((seen) => (seen.path === "/token" ? token : answer(seen)))
    const home = yield* account(signedIn)
    const env = google(fake.url, home).pipe(Layer.provideMerge(DateTime.layerCurrentZoneLocal))

    yield* Command.runWith(cli, { version: "0.0.0", renderErrors: false })(args).pipe(Effect.provide(env))

    return fake.seen.filter((each) => each.path !== "/token")
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

const failCli = (answer: Answer, args: ReadonlyArray<string>) =>
  Effect.gen(function*() {
    const fake = yield* fakeGoogle((seen) => (seen.path === "/token" ? token : answer(seen)))
    const home = yield* account(signedIn)
    const env = google(fake.url, home).pipe(Layer.provideMerge(DateTime.layerCurrentZoneLocal))

    return yield* Command.runWith(cli, { version: "0.0.0", renderErrors: false })(args).pipe(
      Effect.provide(env),
      Effect.flip
    )
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

describe("Cli", () => {
  it.live("drops overlapping labels from removeLabelIds when mail label adds and removes the same label", () =>
    Effect.gen(function*() {
      const seen = yield* runCli(
        ({ path }) =>
          path === "/gmail/labels"
            ? {
              status: 200,
              body: {
                labels: [
                  { id: "Label_1", name: "Work" },
                  { id: "INBOX", name: "INBOX" },
                  { id: "Label_2", name: "Later" }
                ]
              }
            }
            : { status: 200, body: { id: "m1", threadId: "t1", labelIds: ["Label_1", "INBOX"] } },
        ["mail", "label", "m1", "--add", "Work,INBOX", "--remove", "inbox,Later"]
      )

      const modify = seen.find((each) => each.path === "/gmail/messages/m1/modify")

      expect(JSON.parse(modify?.body ?? "")).toEqual({
        addLabelIds: ["Label_1", "INBOX"],
        removeLabelIds: ["Label_2"]
      })
    }))

  it.live("hints to pass --calendar when calendar get 404s on the default primary calendar", () =>
    Effect.gen(function*() {
      const error = yield* failCli(() => ({ status: 404, body: {} }), ["calendar", "get", "evt-1"])

      expect(error._tag).toBe("EventNotFound")
      expect(error.message).toContain("--calendar")
    }))

  it.live("keeps the standard error when calendar get 404s on an explicit calendar", () =>
    Effect.gen(function*() {
      const error = yield* failCli(
        () => ({ status: 404, body: {} }),
        ["calendar", "get", "evt-1", "--calendar", "rosa@example.com"]
      )

      expect(error._tag).toBe("GoogleError")
    }))

  it.live("keeps the standard error when calendar get fails with a non-404 status on primary", () =>
    Effect.gen(function*() {
      const error = yield* failCli(() => ({ status: 403, body: {} }), ["calendar", "get", "evt-1"])

      expect(error._tag).toBe("GoogleError")
    }))
})
