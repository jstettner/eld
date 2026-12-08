import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { DateTime, Effect, FileSystem, Option, Path } from "effect"
import { Job, Time } from "eld"
import { Home } from "eld/Home"
import * as Recent from "eld/Thread/Recent"
import * as RecentFiles from "eld/Thread/RecentFiles"
import { account } from "../Backup/account.ts"

const messageLine = (
  timestamp: string,
  role: string,
  content: string | ReadonlyArray<Readonly<Record<string, string>>>,
  provider?: string
) => JSON.stringify({ type: "message", timestamp, message: { role, provider, content } })

const main = Job.SessionName.make("main")

const imessage = Job.SessionName.make("imessage")

const group = Job.SessionName.make("imessage-group")

const newYork = DateTime.zoneMakeNamedUnsafe("America/New_York")

const since = Time.EpochMillis.make(Date.parse("2026-12-07T14:00:00.000Z"))

const until = Time.EpochMillis.make(Date.parse("2026-12-07T20:00:00.000Z"))

describe("Recent.extract", () => {
  it("keeps user and final assistant text in the window, collapsing intermediate narration and skipping eld banners", () => {
    const lines = [
      messageLine("2026-12-07T13:00:00.000Z", "user", "too early"),
      messageLine("2026-12-07T19:40:00.000Z", "user", [{
        type: "text",
        text: "block off 2 hours for devon offboarding"
      }]),
      messageLine(
        "2026-12-07T19:40:10.000Z",
        "assistant",
        [
          { type: "thinking", thinking: "secret reasoning" },
          { type: "text", text: "Let me check your calendar." },
          { type: "toolCall", name: "calendar_list" }
        ],
        "qwen4-local"
      ),
      messageLine("2026-12-07T19:40:20.000Z", "toolResult", [{ type: "text", text: "raw tool output" }]),
      messageLine(
        "2026-12-07T19:41:36.000Z",
        "assistant",
        [{ type: "text", text: "done, blocked 4 to 6pm today as devon offboarding." }],
        "qwen4-local"
      ),
      messageLine("2026-12-07T19:42:00.000Z", "assistant", [{ type: "text", text: "[injected banner]" }], "eld")
    ]

    const turns = Recent.extract(main, lines, since, until)

    expect(turns.map((turn) => [turn.role, turn.text])).toEqual([
      ["user", "block off 2 hours for devon offboarding"],
      ["assistant", "done, blocked 4 to 6pm today as devon offboarding."]
    ])
  })

  it("formats turns in the person's time zone and returns none when empty", () => {
    expect(Recent.format([], newYork)).toEqual(Option.none())

    const formatted = Recent.format(
      [
        {
          session: main,
          at: Time.EpochMillis.make(Date.parse("2026-12-07T19:41:00.000Z")),
          role: "assistant",
          text: Recent.Excerpt.make("blocked 4 to 6pm today.")
        }
      ],
      newYork
    )

    expect(Option.isSome(formatted)).toBe(true)
    expect(Option.getOrElse(formatted, () => "")).toContain("[main, 2:41 PM] assistant: blocked 4 to 6pm today.")
  })
})

describe("RecentFiles.read", () => {
  it.effect("reads non-excluded sessions and skips excluded group or current sessions", () =>
    Effect.gen(function*() {
      const home = yield* account()
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const now = Time.EpochMillis.make(Date.now())
      const recentAt = new Date(now - 60_000).toISOString()

      const write = (session: Job.SessionName, relative: string, text: string) => {
        const target = path.join(home.sessions, session, relative)

        return fs.makeDirectory(path.dirname(target), { recursive: true }).pipe(
          Effect.andThen(fs.writeFileString(target, `${messageLine(recentAt, "user", text)}\n`))
        )
      }

      yield* write(main, "today.jsonl", "blocked devon offboarding 4 to 6pm")
      yield* write(main, "previous/retired.jsonl", "old retired thread")
      yield* write(imessage, "+15555550199/thread.jsonl", "sounds good")
      yield* write(group, "chat-1/thread.jsonl", "private group chatter")

      const nonSlug = path.join(home.sessions, ".backup", "today.jsonl")

      yield* fs.makeDirectory(path.dirname(nonSlug), { recursive: true }).pipe(
        Effect.andThen(fs.writeFileString(nonSlug, `${messageLine(recentAt, "user", "ignored")}\n`))
      )

      const turns = yield* RecentFiles.read({
        since: Time.EpochMillis.make(now - 60 * 60_000),
        until: now,
        exclude: [imessage, group]
      }).pipe(Effect.provideService(Home, home))

      expect(turns.map((turn) => [turn.session, turn.text])).toEqual([
        [main, "blocked devon offboarding 4 to 6pm"]
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
