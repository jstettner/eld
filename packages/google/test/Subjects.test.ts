import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Fiber, FileSystem, Path, Ref, Schedule, Schema } from "effect"
import { Time } from "eld"
import type * as Extension from "eld/Extension"
import { Directory } from "eld/Paths"
import * as Signal from "eld/Signal/Signal"
import type * as SignalFiles from "eld/Signal/SignalFiles"
import * as Timers from "../src/Timers.ts"
import * as Watch from "../src/Watch.ts"
import * as Wire from "../src/Wire.ts"
import { account, fakeGoogle, google, type Seen, signedIn, token } from "./fake.ts"

const config: Watch.Config = {
  calendars: [Wire.CalendarId.make("sam@x.com")],
  mailEvery: Time.Minutes.make(2),
  calendarEvery: Time.Minutes.make(5)
}

const answer = (seen: Seen) => {
  if (seen.path === "/token") return token

  if (seen.path === "/gmail/profile") return { status: 200, body: { historyId: "100" } }

  if (seen.path === "/gmail/history") {
    return {
      status: 200,
      body: {
        historyId: "120",
        history: [{ messagesAdded: [{ message: { id: "m1", threadId: "t1", labelIds: ["INBOX"] } }] }]
      }
    }
  }

  if (seen.query.get("singleEvents") === "true") return { status: 200, body: { items: [] } }

  return { status: 200, body: { items: [{ id: "e1", status: "cancelled" }], nextSyncToken: "s1" } }
}

describe("subjects", () => {
  it("names one subject for an event's upcoming and ended timers", () => {
    const event: Wire.Event = {
      id: Wire.EventId.make("e1"),
      start: { dateTime: Wire.Instant.make("2026-12-01T15:00:00Z") },
      end: { dateTime: Wire.Instant.make("2026-12-01T16:00:00Z") }
    }

    const timers = Timers.timers(
      [{ calendar: Wire.CalendarId.make("primary"), event }],
      Time.EpochMillis.make(Date.parse("2026-12-01T08:00:00Z"))
    )

    expect(timers.map(({ kind, subject }) => `${kind} ${subject}`)).toEqual([
      "google/upcoming gcal:e1",
      "google/ended gcal:e1"
    ])
  })

  it.live("names a subject for new mail, and the same one for a calendar change as for its timers", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path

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

      const subjects = Ref.get(emitted).pipe(
        Effect.map((all) => all.map(({ kind, subject }) => `${kind} ${subject}`).toSorted())
      )

      const state = fs.readFileString(path.join(storage, "watch.json")).pipe(
        Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(Watch.State)))
      )

      const run = (done: Effect.Effect<boolean>) =>
        Effect.gen(function*() {
          const fiber = yield* Effect.forkChild(Watch.run(config, sensing).pipe(Effect.provide(google(fake.url, home))))

          yield* done.pipe(
            Effect.flatMap((ok) => (ok ? Effect.void : Effect.fail("not yet"))),
            Effect.retry({ schedule: Schedule.spaced("10 millis"), times: 300 }),
            Effect.orDie
          )
          yield* Fiber.interrupt(fiber)
        })

      yield* run(
        state.pipe(
          Effect.map((value) => value.mail === "100" && value.calendars[config.calendars[0]!] === "s1"),
          Effect.orElseSucceed(() => false)
        )
      )
      yield* run(subjects.pipe(Effect.map((seen) => seen.length >= 2)))

      expect(yield* subjects).toEqual(["google/calendar gcal:e1", "google/mail gmail:m1"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
