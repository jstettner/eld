import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Fiber, FileSystem, Path, Ref, Schedule, Schema } from "effect"
import { Time } from "eld"
import type * as Extension from "eld/Extension"
import { Directory } from "eld/Paths"
import * as Signal from "eld/Signal/Signal"
import type * as SignalFiles from "eld/Signal/SignalFiles"
import * as Watch from "../src/Watch.ts"
import * as Wire from "../src/Wire.ts"
import { account, fakeGoogle, google, type Seen, signedIn, token } from "./fake.ts"

const config: Watch.Config = {
  calendars: [Wire.CalendarId.make("jack@x.com")],
  mailEvery: Time.Minutes.make(2),
  calendarEvery: Time.Minutes.make(5)
}

describe("Watch.run", () => {
  it.live("starts from now, then turns new inbox mail and calendar changes into signals after a restart", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      let later = false
      const starts = new Date(Date.now() + 6 * 3_600_000).toISOString()
      const ends = new Date(Date.now() + 7 * 3_600_000).toISOString()

      const answer = (seen: Seen) => {
        if (seen.path === "/token") return token

        if (seen.path === "/gmail/profile") return { status: 200, body: { historyId: "100" } }

        if (seen.path === "/gmail/history") {
          return {
            status: 200,
            body: {
              historyId: "120",
              history: [{
                messagesAdded: [
                  { message: { id: "m1", threadId: "t1", labelIds: ["INBOX", "UNREAD"] } },
                  { message: { id: "m2", threadId: "t2", labelIds: ["SENT"] } }
                ]
              }]
            }
          }
        }

        if (seen.path === "/gmail/messages/m1") {
          return { status: 200, body: { id: "m1", threadId: "t1", internalDate: String(Date.now() - 1000) } }
        }

        if (seen.query.get("singleEvents") === "true") {
          return {
            status: 200,
            body: { items: [{ id: "meeting", start: { dateTime: starts }, end: { dateTime: ends } }] }
          }
        }

        return later
          ? { status: 200, body: { items: [{ id: "e1", status: "cancelled" }], nextSyncToken: "s2" } }
          : { status: 200, body: { items: [{ id: "old" }], nextSyncToken: "s1" } }
      }

      const fake = yield* fakeGoogle(answer)
      const home = yield* account(signedIn)
      const storage = Directory.make(yield* fs.makeTempDirectoryScoped())
      const emitted = yield* Ref.make<ReadonlyArray<SignalFiles.Draft>>([])

      const sensing: Extension.Sensing = {
        storage,
        emit: (draft) =>
          Ref.update(emitted, (all) => [...all, draft]).pipe(
            Effect.as({ ...draft, id: Signal.Id.make(`${draft.at}-a`) })
          ),
        cancel: () => Effect.void
      }

      const state = fs.readFileString(path.join(storage, "watch.json")).pipe(
        Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(Watch.State)))
      )

      const until = (done: (value: Watch.State) => boolean) =>
        state.pipe(
          Effect.flatMap((value) => (done(value) ? Effect.void : Effect.fail("not yet"))),
          Effect.retry({ schedule: Schedule.spaced("10 millis"), times: 300 }),
          Effect.orDie
        )

      const once = (done: Parameters<typeof until>[0]) =>
        Effect.gen(function*() {
          const fiber = yield* Effect.forkChild(Watch.run(config, sensing).pipe(Effect.provide(google(fake.url, home))))

          yield* until(done)
          yield* Fiber.interrupt(fiber)
        })

      yield* once((value) =>
        value.timers !== undefined && value.mail === "100" &&
        value.calendars[Wire.CalendarId.make("jack@x.com")] === "s1"
      )

      expect((yield* Ref.get(emitted)).map(({ kind, key }) => `${kind} ${key}`).toSorted()).toEqual([
        "google/ended meeting ended",
        "google/upcoming meeting upcoming"
      ])

      yield* Ref.set(emitted, [])

      later = true
      yield* once((value) => value.mail === "120" && value.calendars[Wire.CalendarId.make("jack@x.com")] === "s2")

      const kinds = (yield* Ref.get(emitted)).map(({ kind, key, data }) => ({ kind, key, data })).toSorted((a, b) =>
        a.kind.localeCompare(b.kind)
      )

      expect(kinds).toEqual([
        {
          kind: "google/calendar",
          key: "jack@x.com e1",
          data: { calendar: "jack@x.com", id: "e1", status: "cancelled" }
        },
        { kind: "google/mail", key: "m1", data: { id: "m1", threadId: "t1" } }
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("stamps mail signals with Gmail's internalDate, clamping future times and falling back to now", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const past = Date.now() - 60_000
      const future = Date.now() + 60_000

      const answer = (seen: Seen) => {
        if (seen.path === "/token") return token

        if (seen.path === "/gmail/profile") return { status: 200, body: { historyId: "100" } }

        if (seen.path === "/gmail/history") {
          return {
            status: 200,
            body: {
              historyId: "120",
              history: [{
                messagesAdded: [
                  { message: { id: "m-past", threadId: "t1", labelIds: ["INBOX"] } },
                  { message: { id: "m-future", threadId: "t2", labelIds: ["INBOX"] } },
                  { message: { id: "m-missing", threadId: "t3", labelIds: ["INBOX"] } },
                  { message: { id: "m-fail", threadId: "t4", labelIds: ["INBOX"] } }
                ]
              }]
            }
          }
        }

        if (seen.path === "/gmail/messages/m-past") {
          return { status: 200, body: { id: "m-past", threadId: "t1", internalDate: String(past) } }
        }

        if (seen.path === "/gmail/messages/m-future") {
          return { status: 200, body: { id: "m-future", threadId: "t2", internalDate: String(future) } }
        }

        if (seen.path === "/gmail/messages/m-missing") {
          return { status: 200, body: { id: "m-missing", threadId: "t3" } }
        }

        if (seen.path === "/gmail/messages/m-fail") {
          return { status: 404, body: {} }
        }

        return { status: 200, body: { items: [], nextSyncToken: "s1" } }
      }

      const fake = yield* fakeGoogle(answer)
      const home = yield* account(signedIn)
      const storage = Directory.make(yield* fs.makeTempDirectoryScoped())

      yield* fs.writeFileString(
        path.join(storage, "watch.json"),
        JSON.stringify({ mail: "100", calendars: {} })
      )

      const emitted = yield* Ref.make<ReadonlyArray<SignalFiles.Draft>>([])

      const sensing: Extension.Sensing = {
        storage,
        emit: (draft) =>
          Ref.update(emitted, (all) => [...all, draft]).pipe(
            Effect.as({ ...draft, id: Signal.Id.make(`${draft.at}-a`) })
          ),
        cancel: () => Effect.void
      }

      const state = fs.readFileString(path.join(storage, "watch.json")).pipe(
        Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(Watch.State)))
      )

      const before = Date.now()

      const fiber = yield* Effect.forkChild(
        Watch.run({ ...config, calendars: [] }, sensing).pipe(Effect.provide(google(fake.url, home)))
      )

      yield* state.pipe(
        Effect.flatMap((value) => (value.mail === "120" ? Effect.void : Effect.fail("not yet"))),
        Effect.retry({ schedule: Schedule.spaced("10 millis"), times: 300 }),
        Effect.orDie
      )

      yield* Fiber.interrupt(fiber)

      const after = Date.now()
      const byKey = new Map((yield* Ref.get(emitted)).map((each) => [each.key, each]))

      expect(byKey.get(Signal.Key.make("m-past"))?.at).toBe(past)

      for (const key of ["m-future", "m-missing", "m-fail"]) {
        const at = byKey.get(Signal.Key.make(key))?.at

        expect(at).toBeGreaterThanOrEqual(before)
        expect(at).toBeLessThanOrEqual(after)
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
