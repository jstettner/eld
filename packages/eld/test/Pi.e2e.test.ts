import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import * as FakeLlm from "@eld/sdk/FakeLlm"
import { Effect, Option, Path } from "effect"
import { Extension, Job, Settings, Thread, Trigger } from "eld"
import * as Environment from "eld/Environment/Environment"
import { Home } from "eld/Home"
import { Pi } from "eld/Pi"
import * as Calibration from "eld/Signal/Calibration"
import * as Signal from "eld/Signal/Signal"
import * as ThreadFiles from "eld/Thread/ThreadFiles"
import { account } from "./Backup/account.ts"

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

  it.live("stamps sent-from-elsewhere notes with local time and carries their Subjects", () =>
    Effect.gen(function*() {
      const home = yield* account()
      const llm = yield* FakeLlm.start([FakeLlm.reply("got it")])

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
          { zone: Trigger.Zone.make("America/New_York") },
          { text: Thread.Text.make("will do it later"), images: [] },
          Option.none()
        )).pipe(Effect.provide(Pi.layer), Effect.provideService(Home, home))

      const payload = llm.requests[0] ?? ""

      expect(payload).toContain("America/New_York")
      expect(payload).toContain("Subjects: vault:tasks/Rotate password.md")
      expect(payload).toContain("reminder from proactive")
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
