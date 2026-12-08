import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Option, Path } from "effect"
import { Extension, Job, Settings, Thread } from "eld"
import * as Environment from "eld/Environment/Environment"
import { Home } from "eld/Home"
import { Pi } from "eld/Pi"
import * as Calibration from "eld/Signal/Calibration"
import * as Signal from "eld/Signal/Signal"
import * as ThreadFiles from "eld/Thread/ThreadFiles"
import { account } from "./Backup/account.ts"
import * as FakeLlm from "./fixtures/FakeLlm.ts"

const sessionConfig = (model: string): Settings.Session => ({
  extensions: [],
  skills: [],
  model: Settings.ModelName.make(model)
})

const dmChat = (thread: string): Environment.Chat =>
  Environment.Run.cases.Chat.make({
    listener: Extension.Name.make("bluebubbles"),
    thread: Thread.Name.make(thread)
  })

const turnLine = (at: string, role: string, text: string) =>
  `${JSON.stringify({ type: "message", timestamp: at, message: { role, content: text } })}\n`

describe("Pi.layer E2E", () => {
  it.live("handles the first message on a brand-new 1:1 thread without ENOENT", () =>
    Effect.gen(function*() {
      const home = yield* account()
      const llm = yield* FakeLlm.start([FakeLlm.reply("hello new thread")])

      const reply = yield* Effect.flatMap(Pi, (pi) =>
        pi.turn(
          Job.SessionName.make("imessage"),
          sessionConfig(llm.model),
          dmChat("+15550001111"),
          {},
          { text: Thread.Text.make("hi there"), images: [] },
          Option.none()
        )).pipe(Effect.provide(Pi.layer), Effect.provideService(Home, home))

      expect(reply).toBe("hello new thread")
      expect(llm.requests).toHaveLength(1)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("injects recent non-group turns and sent Subjects while skipping group chats, previous/, and non-slug dirs", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const home = yield* account()
      const llm = yield* FakeLlm.start([FakeLlm.reply("got it")])
      const recentAt = new Date(Date.now() - 60_000).toISOString()

      yield* fs.makeDirectory(home.root, { recursive: true })
      yield* fs.writeFileString(
        home.settings,
        JSON.stringify({
          sessions: { main: {}, imessage: {}, "imessage-group": {} },
          listeners: [{ module: "/tmp/ext.ts", session: "imessage", groupSession: "imessage-group", config: {} }]
        })
      )

      const write = (relative: string, text: string) => {
        const target = path.join(home.sessions, relative)

        return fs.makeDirectory(path.dirname(target), { recursive: true }).pipe(
          Effect.andThen(fs.writeFileString(target, turnLine(recentAt, "user", text)))
        )
      }

      yield* write("main/today.jsonl", "blocked devon offboarding 4 to 6pm")
      yield* write("main/previous/retired.jsonl", "retired-fresh-secret")
      yield* write(".backup/ignored.jsonl", "non-slug-dir-secret")
      yield* write("imessage-group/g1/today.jsonl", "group-chat-secret")

      yield* ThreadFiles.note(
        Job.SessionName.make("imessage"),
        Thread.Name.make("+15550002222"),
        Thread.Text.make("reminder from proactive"),
        [Signal.Subject.make("vault:tasks/Rotate password.md")]
      ).pipe(Effect.provideService(Home, home))

      yield* Effect.flatMap(Pi, (pi) =>
        pi.turn(
          Job.SessionName.make("imessage"),
          sessionConfig(llm.model),
          dmChat("+15550002222"),
          {},
          { text: Thread.Text.make("will do it later"), images: [] },
          Option.none()
        )).pipe(Effect.provide(Pi.layer), Effect.provideService(Home, home))

      const payload = llm.requests[0] ?? ""

      expect(payload).toContain("blocked devon offboarding 4 to 6pm")
      expect(payload).toContain("Subjects: vault:tasks/Rotate password.md")
      expect(payload).not.toContain("group-chat-secret")
      expect(payload).not.toContain("retired-fresh-secret")
      expect(payload).not.toContain("non-slug-dir-secret")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("fails closed and omits cross-session context when eld.json is unreadable", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const home = yield* account()
      const llm = yield* FakeLlm.start([FakeLlm.reply("ok")])
      const recentAt = new Date(Date.now() - 60_000).toISOString()

      yield* fs.makeDirectory(home.root, { recursive: true })
      yield* fs.writeFileString(home.settings, "{ broken json")

      const groupFile = path.join(home.sessions, "imessage-group", "g1", "today.jsonl")

      yield* fs.makeDirectory(path.dirname(groupFile), { recursive: true })
      yield* fs.writeFileString(groupFile, turnLine(recentAt, "user", "must-not-leak-group-secret"))

      yield* Effect.flatMap(Pi, (pi) =>
        pi.turn(
          Job.SessionName.make("imessage"),
          sessionConfig(llm.model),
          dmChat("+15550003333"),
          {},
          { text: Thread.Text.make("hello"), images: [] },
          Option.none()
        )).pipe(Effect.provide(Pi.layer), Effect.provideService(Home, home))

      expect(llm.requests[0] ?? "").not.toContain("must-not-leak-group-secret")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("surfaces [Calibration] budget notice in tool_result when a session writes an over-budget calibration file", () =>
    Effect.gen(function*() {
      const path = yield* Path.Path
      const home = yield* account()
      const general = path.join(home.calibration, "general.md")

      const llm = yield* FakeLlm.start([
        FakeLlm.toolCall("write", {
          path: general,
          content: `# General\n\n## One\n\n${"x".repeat(Calibration.LIMIT + 100)}\n`
        }),
        FakeLlm.reply("updated")
      ])

      yield* Effect.flatMap(Pi, (pi) =>
        pi.turn(
          Job.SessionName.make("imessage"),
          sessionConfig(llm.model),
          dmChat("+15550004444"),
          {},
          { text: Thread.Text.make("update calibration"), images: [] },
          Option.none()
        )).pipe(Effect.provide(Pi.layer), Effect.provideService(Home, home))

      expect(llm.requests).toHaveLength(2)
      expect(llm.requests[1] ?? "").toContain("[Calibration]")
      expect(llm.requests[1] ?? "").toContain("general.md")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
