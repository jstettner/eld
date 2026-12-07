import { DefaultResourceLoader } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { DateTime, Effect, FileSystem, Layer, Predicate } from "effect"
import type { HttpClient } from "effect/http"
import type { Auth, Endpoints } from "../src/Auth.ts"
import calendarExtension from "../src/calendar.ts"
import * as Tools from "../src/Calendar/Tools.ts"
import { account, type Answer, fakeGoogle, google, signedIn, token } from "./fake.ts"

type CalendarEnv = Auth | Endpoints | HttpClient.HttpClient | DateTime.CurrentTimeZone

const withEnv = <A, E>(answer: Answer, effect: Effect.Effect<A, E, CalendarEnv>) =>
  Effect.gen(function*() {
    const fake = yield* fakeGoogle((seen) => (seen.path === "/token" ? token : answer(seen)))
    const home = yield* account(signedIn)

    const env = google(fake.url, home).pipe(
      Layer.provideMerge(DateTime.layerCurrentZone(DateTime.zoneMakeNamedUnsafe("America/New_York")))
    )

    const result = yield* effect.pipe(Effect.provide(env))

    return {
      result,
      seen: fake.seen.filter((each) => each.path !== "/token")
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

describe("calendar extension", () => {
  it.live("registers only Calendar tools and disposes its runtime on session_shutdown", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()

      const loaded = yield* Effect.promise(async () => {
        const loader = new DefaultResourceLoader({
          cwd: directory,
          agentDir: directory,
          extensionFactories: [calendarExtension],
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true
        })

        await loader.reload()

        const ext = loader.getExtensions().extensions[0]!
        const names = Array.from(ext.tools.keys()).toSorted()

        for (const handler of ext.handlers.get("session_shutdown") ?? []) await handler()

        return names
      })

      expect(loaded).toEqual([
        "calendar_create",
        "calendar_delete",
        "calendar_get",
        "calendar_list",
        "calendar_rsvp",
        "calendar_update"
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})

describe("Calendar tools", () => {
  it.live("calendar_list merges events from every readable calendar, soonest first", () =>
    Effect.gen(function*() {
      const { result, seen } = yield* withEnv(
        ({ path }) => {
          if (path === "/calendar/users/me/calendarList") {
            return {
              status: 200,
              body: {
                items: [
                  { id: "bot@x.com", accessRole: "owner" },
                  { id: "busy@x.com", accessRole: "freeBusyReader" },
                  { id: "jack@x.com", accessRole: "reader" }
                ]
              }
            }
          }

          if (path === "/calendar/calendars/bot%40x.com/events") {
            return {
              status: 200,
              body: {
                items: [{
                  id: "late",
                  summary: "Dinner",
                  start: { dateTime: "2026-12-05T19:00:00-05:00" },
                  end: { dateTime: "2026-12-05T20:00:00-05:00" }
                }]
              }
            }
          }

          return {
            status: 200,
            body: {
              items: [{
                id: "early",
                summary: "Standup",
                start: { dateTime: "2026-12-04T09:00:00-05:00" },
                end: { dateTime: "2026-12-04T09:30:00-05:00" }
              }]
            }
          }
        },
        Tools.list({ from: "2026-12-04", to: "2026-12-06" })
      )

      const events = JSON.parse(result)

      expect(events.map((each: { id: string; calendar: string }) => [each.id, each.calendar])).toEqual([
        ["early", "jack@x.com"],
        ["late", "bot@x.com"]
      ])
      expect(seen.some((each) => each.path.includes("busy%40x.com"))).toBe(false)
      expect(seen[1]?.query.get("timeMin")).toBe("2026-12-04T00:00:00.000-05:00")
      expect(seen[1]?.query.get("timeMax")).toBe("2026-12-07T00:00:00.000-05:00")
    }))

  it.live("calendar_get reads one event and reports EventNotFound on default primary 404", () =>
    Effect.gen(function*() {
      const { result } = yield* withEnv(
        () => ({
          status: 200,
          body: {
            id: "evt-1",
            summary: "Dentist",
            start: { dateTime: "2026-12-04T14:00:00-05:00" },
            end: { dateTime: "2026-12-04T15:00:00-05:00" }
          }
        }),
        Tools.get({ id: "evt-1", calendar: "jack@x.com" })
      )

      expect(JSON.parse(result)).toMatchObject({ id: "evt-1", calendar: "jack@x.com", summary: "Dentist" })

      const { result: missing } = yield* withEnv(
        () => ({ status: 404, body: {} }),
        Effect.flip(Tools.get({ id: "evt-missing" }))
      )

      expect(missing._tag).toBe("EventNotFound")
    }))

  it.live("calendar_create posts the event body with free and updates options", () =>
    Effect.gen(function*() {
      const { result, seen } = yield* withEnv(
        () => ({
          status: 200,
          body: {
            id: "evt-new",
            summary: "Focus",
            location: "Home",
            transparency: "transparent",
            start: { dateTime: "2026-12-05T10:00:00-05:00" },
            end: { dateTime: "2026-12-05T11:30:00-05:00" }
          }
        }),
        Tools.create({
          summary: "Focus",
          start: "2026-12-05T10:00:00-05:00",
          end: "2026-12-05T11:30:00-05:00",
          location: "Home",
          description: "Deep work",
          attendees: ["alice@x.com"],
          free: true,
          updates: "none"
        })
      )

      expect(JSON.parse(result)).toMatchObject({ action: "created", id: "evt-new", busy: false })
      expect(seen[0]?.method).toBe("POST")
      expect(seen[0]?.query.get("sendUpdates")).toBe("none")
      expect(JSON.parse(seen[0]?.body ?? "")).toEqual({
        summary: "Focus",
        location: "Home",
        description: "Deep work",
        start: { dateTime: "2026-12-05T10:00:00-05:00", date: null },
        end: { dateTime: "2026-12-05T11:30:00-05:00", date: null },
        attendees: [{ email: "alice@x.com" }],
        transparency: "transparent"
      })
    }))

  it.live("calendar_update patches only the given fields including free: false -> opaque", () =>
    Effect.gen(function*() {
      const { result, seen } = yield* withEnv(
        () => ({
          status: 200,
          body: {
            id: "evt-1",
            summary: "Renamed",
            transparency: "opaque"
          }
        }),
        Tools.update({
          id: "evt-1",
          calendar: "team@x.com",
          summary: "Renamed",
          free: false,
          updates: "externalOnly"
        })
      )

      expect(JSON.parse(result)).toMatchObject({ action: "updated", id: "evt-1", calendar: "team@x.com", busy: true })
      expect(seen[0]?.method).toBe("PATCH")
      expect(seen[0]?.path).toBe("/calendar/calendars/team%40x.com/events/evt-1")
      expect(seen[0]?.query.get("sendUpdates")).toBe("externalOnly")
      expect(JSON.parse(seen[0]?.body ?? "")).toEqual({ summary: "Renamed", transparency: "opaque" })
    }))

  it.live("calendar_update clears the opposing time field when switching between all-day and timed", () =>
    Effect.gen(function*() {
      const { seen: toTimed } = yield* withEnv(
        () => ({
          status: 200,
          body: {
            id: "evt-1",
            start: { dateTime: "2026-12-05T10:00:00-05:00" },
            end: { dateTime: "2026-12-05T11:00:00-05:00" }
          }
        }),
        Tools.update({
          id: "evt-1",
          start: "2026-12-05T10:00:00-05:00",
          end: "2026-12-05T11:00:00-05:00"
        })
      )

      expect(JSON.parse(toTimed[0]?.body ?? "")).toEqual({
        start: { dateTime: "2026-12-05T10:00:00-05:00", date: null },
        end: { dateTime: "2026-12-05T11:00:00-05:00", date: null }
      })

      const { seen: toAllDay } = yield* withEnv(
        () => ({
          status: 200,
          body: {
            id: "evt-1",
            start: { date: "2026-12-05" },
            end: { date: "2026-12-06" }
          }
        }),
        Tools.update({
          id: "evt-1",
          start: "2026-12-05",
          end: "2026-12-06"
        })
      )

      expect(JSON.parse(toAllDay[0]?.body ?? "")).toEqual({
        start: { date: "2026-12-05", dateTime: null },
        end: { date: "2026-12-06", dateTime: null }
      })
    }))

  it.live("calendar_delete deletes the event and returns action deleted", () =>
    Effect.gen(function*() {
      const { result, seen } = yield* withEnv(
        () => ({ status: 204, body: {} }),
        Tools.remove({ id: "evt-9", calendar: "primary", updates: "none" })
      )

      expect(JSON.parse(result)).toEqual({ action: "deleted", id: "evt-9" })
      expect(seen[0]?.method).toBe("DELETE")
      expect(seen[0]?.path).toBe("/calendar/calendars/primary/events/evt-9")
      expect(seen[0]?.query.get("sendUpdates")).toBe("none")
    }))

  it.live("calendar_rsvp updates only self attendee status and refuses when not invited", () =>
    Effect.gen(function*() {
      const { result, seen } = yield* withEnv(
        ({ method }) =>
          method === "GET"
            ? {
              status: 200,
              body: {
                id: "evt-inv",
                summary: "Sync",
                attendees: [
                  { email: "bot@x.com", self: true, responseStatus: "needsAction" },
                  { email: "host@x.com", organizer: true, responseStatus: "accepted" }
                ]
              }
            }
            : {
              status: 200,
              body: {
                id: "evt-inv",
                summary: "Sync",
                attendees: [
                  { email: "bot@x.com", self: true, responseStatus: "accepted" },
                  { email: "host@x.com", organizer: true, responseStatus: "accepted" }
                ]
              }
            },
        Tools.rsvp({ id: "evt-inv", answer: "accepted", updates: "all" })
      )

      expect(JSON.parse(result)).toMatchObject({ action: "accepted", id: "evt-inv" })
      expect(JSON.parse(seen[1]?.body ?? "")).toEqual({
        attendees: [
          { email: "bot@x.com", self: true, responseStatus: "accepted" },
          { email: "host@x.com", organizer: true, responseStatus: "accepted" }
        ]
      })

      const { result: uninvited } = yield* withEnv(
        () => ({ status: 200, body: { id: "evt-2", attendees: [{ email: "host@x.com" }] } }),
        Effect.flip(Tools.rsvp({ id: "evt-2", answer: "declined" }))
      )

      expect(uninvited._tag).toBe("CalendarRefused")
    }))

  it.live("rejects invalid parameters and missing time zone offsets with CalendarRefused", () =>
    Effect.gen(function*() {
      const failures = yield* withEnv(
        () => ({ status: 500, body: {} }),
        Effect.forEach([
          Tools.list({ from: "2026-12-01T09:00:00" }),
          Tools.list({ from: "2026-13-45" }),
          Tools.list({ from: "2026-02-30" }),
          Tools.list({ to: "fooZ" }),
          Tools.list({ to: "2026-12-01T99:00:00Z" }),
          Tools.get({ id: "" }),
          Tools.create({ summary: "No offset", start: "2026-12-01T09:00:00", end: "2026-12-01T10:00:00-05:00" }),
          Tools.create({ summary: "Bad date", start: "2026-13-45", end: "2026-12-02" }),
          Tools.create({ summary: "Feb 30", start: "2026-02-30", end: "2026-03-01" }),
          Tools.create({ summary: "Garbage", start: "fooZ", end: "2026-12-02" }),
          Tools.create({ summary: "Bad hour", start: "2026-12-01T99:00:00Z", end: "2026-12-01T10:00:00Z" }),
          Tools.create({ summary: "   ", start: "2026-12-01", end: "2026-12-02" }),
          Tools.create({ start: "2026-12-01", end: "2026-12-02" }),
          Tools.update({ id: "evt-1", start: "not-a-time" }),
          Tools.update({ id: "evt-1", start: "2026-13-45" }),
          Tools.update({ id: "evt-1", start: "2026-02-30" }),
          Tools.update({ id: "evt-1", end: "fooZ" }),
          Tools.update({ id: "evt-1", end: "2026-12-01T99:00:00Z" }),
          Tools.remove({ id: "" }),
          Tools.rsvp({ id: "evt-1", answer: "maybe" })
        ], (effect) => Effect.flip(effect))
      )

      expect(failures.result.every(Predicate.isTagged("CalendarRefused"))).toBe(true)
      expect(failures.seen).toEqual([])
    }))
})
