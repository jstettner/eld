import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { DateTime, Effect, Option } from "effect"
import { TestClock } from "effect/testing"
import * as Calendar from "../src/Calendar/Calendar.ts"
import * as Client from "../src/Client.ts"
import * as Wire from "../src/Wire.ts"
import { account, type Answer, fakeGoogle, google, signedIn, token } from "./fake.ts"

const withClient = <A, E>(answer: Answer, use: (client: Client.Client) => Effect.Effect<A, E>) =>
  Effect.gen(function*() {
    const fake = yield* fakeGoogle((seen) => (seen.path === "/token" ? token : answer(seen)))
    const home = yield* account(signedIn)
    const result = yield* Client.make.pipe(Effect.flatMap(use), Effect.provide(google(fake.url, home)))

    return { result, seen: fake.seen.filter((each) => each.path !== "/token") }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

describe("Client", () => {
  it.live("searches, then reads each match's headers, signed with the access token", () =>
    Effect.gen(function*() {
      const { result, seen } = yield* withClient(
        ({ path }) =>
          path === "/gmail/messages"
            ? { status: 200, body: { messages: [{ id: "a", threadId: "t" }, { id: "b", threadId: "t" }] } }
            : { status: 200, body: { id: path.split("/").at(-1), threadId: "t", snippet: "hi" } },
        (client) => client.search("is:unread", Client.max(5))
      )

      expect(result.map((each) => each.id)).toEqual(["a", "b"])
      expect(seen[0]?.query.get("q")).toBe("is:unread")
      expect(seen.every((each) => each.authorization === "Bearer access")).toBe(true)
    }))

  it.live("follows every page of history to the latest history id", () =>
    Effect.gen(function*() {
      const { result } = yield* withClient(
        ({ query }) =>
          query.get("pageToken") === null
            ? { status: 200, body: { history: [{ messagesAdded: [] }], historyId: "5", nextPageToken: "p2" } }
            : { status: 200, body: { history: [{}], historyId: "9" } },
        (client) => client.history(Wire.HistoryId.make("1"))
      )

      expect(result.records).toHaveLength(2)
      expect(result.latest).toBe("9")
    }))

  it.live("says when Gmail's history no longer reaches back that far", () =>
    Effect.gen(function*() {
      const { result } = yield* withClient(
        () => ({ status: 404, body: {} }),
        (client) => client.history(Wire.HistoryId.make("1")).pipe(Effect.flip)
      )

      expect(result._tag).toBe("GoogleGone")
    }))

  it.live("lists every calendar the account can see, across pages", () =>
    Effect.gen(function*() {
      const { result, seen } = yield* withClient(
        ({ query }) =>
          query.get("pageToken") === null
            ? { status: 200, body: { items: [{ id: "bot@x.com", accessRole: "owner" }], nextPageToken: "p2" } }
            : { status: 200, body: { items: [{ id: "jack@x.com", accessRole: "reader" }] } },
        (client) => client.calendars()
      )

      expect(result.map((each) => each.id)).toEqual(["bot@x.com", "jack@x.com"])
      expect(seen[0]?.path).toBe("/calendar/users/me/calendarList")
    }))

  it.live("syncs a calendar across pages and keeps its next sync token", () =>
    Effect.gen(function*() {
      const { result, seen } = yield* withClient(
        ({ query }) =>
          query.get("pageToken") === null
            ? { status: 200, body: { items: [{ id: "e1" }], nextPageToken: "p2" } }
            : { status: 200, body: { items: [{ id: "e2", status: "cancelled" }], nextSyncToken: "s2" } },
        (client) => client.sync(Wire.CalendarId.make("jack@x.com"), Option.some(Wire.SyncToken.make("s1")))
      )

      expect(result.events.map((each) => each.id)).toEqual(["e1", "e2"])
      expect(result.next).toEqual(Option.some("s2"))
      expect(seen[0]?.path).toBe("/calendar/calendars/jack%40x.com/events")
      expect(seen[0]?.query.get("syncToken")).toBe("s1")
    }))

  it.effect("uses the clock for timeMin on an initial calendar sync", () =>
    Effect.gen(function*() {
      const at = DateTime.makeUnsafe("2026-12-01T10:30:00Z")
      yield* TestClock.setTime(DateTime.toEpochMillis(at))

      const { seen } = yield* withClient(
        () => ({ status: 200, body: { items: [], nextSyncToken: "s1" } }),
        (client) => client.sync(Wire.CalendarId.make("primary"), Option.none())
      )

      expect(seen[0]?.query.get("timeMin")).toBe(DateTime.formatIso(at))
    }))

  it.live("says when a calendar's sync token has expired", () =>
    Effect.gen(function*() {
      const { result } = yield* withClient(
        () => ({ status: 410, body: {} }),
        (client) =>
          client.sync(Wire.CalendarId.make("primary"), Option.some(Wire.SyncToken.make("old"))).pipe(Effect.flip)
      )

      expect(result._tag).toBe("GoogleGone")
    }))

  it.live("sends only the event fields given, with nothing empty for Google to refuse", () =>
    Effect.gen(function*() {
      const { seen } = yield* withClient(
        () => ({ status: 200, body: { id: "e1" } }),
        (client) =>
          client.create(Wire.CalendarId.make("primary"), {
            summary: Calendar.text("Lunch"),
            start: Calendar.at("2026-12-02T12:00:00-05:00"),
            end: Calendar.at("2026-12-02T13:00:00-05:00")
          }, "none")
      )

      expect(JSON.parse(seen[0]?.body ?? "")).toEqual({
        summary: "Lunch",
        start: { dateTime: "2026-12-02T12:00:00-05:00", date: null },
        end: { dateTime: "2026-12-02T13:00:00-05:00", date: null }
      })
      expect(seen[0]?.query.get("sendUpdates")).toBe("none")
    }))

  it.live("fetches an attachment body by message and attachment id", () =>
    Effect.gen(function*() {
      const data = Buffer.from("hello", "utf8").toString("base64url")

      const { result, seen } = yield* withClient(
        () => ({ status: 200, body: { size: 5, data } }),
        (client) => client.attachment(Wire.MessageId.make("m1"), Wire.AttachmentId.make("att/1"))
      )

      expect(result).toEqual({ size: 5, data })
      expect(seen[0]?.path).toBe("/gmail/messages/m1/attachments/att%2F1")
      expect(seen[0]?.authorization).toBe("Bearer access")
    }))
})
