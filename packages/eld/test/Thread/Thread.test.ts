import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Option } from "effect"
import { Job, Thread } from "eld"
import { Home } from "eld/Home"
import * as Signal from "eld/Signal/Signal"
import * as ThreadFiles from "eld/Thread/ThreadFiles"
import { account } from "../Backup/account.ts"

describe("Thread", () => {
  it("names a thread safely from any chat id", () => {
    expect(Thread.nameOf("+15551234567")).toBe("+15551234567")
    expect(Thread.nameOf("iMessage;+;chat 12/34")).toBe("iMessage_+_chat_12_34")
    expect(Thread.nameOf("")).toBe("_")
  })

  it("includes subjects in sentContext when present and leaves them out when absent", () => {
    const text = Thread.Text.make("Reminder: call Ben.")
    const subject = Signal.Subject.make("vault:tasks/Call Ben.md")

    expect(Thread.sentContext(text, [])).not.toContain("Subjects:")
    expect(Thread.sentContext(text, [subject])).toContain("Subjects: vault:tasks/Call Ben.md")
    expect(Thread.sentContext(text, [subject])).toContain(text)
  })
})

describe("ThreadFiles notes", () => {
  const session = Job.SessionName.make("imessage-group")
  const thread = Thread.Name.make("chat-42")

  it.effect("distinguishes Sent and Heard notes in waiting and preserves both in order on take", () =>
    Effect.gen(function*() {
      const home = yield* account()
      const provide = Effect.provideService(Home, home)

      expect(yield* ThreadFiles.waiting(session, thread).pipe(provide)).toBe(false)

      yield* ThreadFiles.hear(session, thread, Thread.Text.make("[Ben] see you at 7")).pipe(provide)

      expect(yield* ThreadFiles.waiting(session, thread).pipe(provide)).toBe(false)

      yield* ThreadFiles.note(session, thread, Thread.Text.make("Reminder: dinner at 7")).pipe(provide)

      expect(yield* ThreadFiles.waiting(session, thread).pipe(provide)).toBe(true)

      yield* ThreadFiles.hear(session, thread, Thread.Text.make("[Rosa] on my way")).pipe(provide)

      const taken = yield* ThreadFiles.take(session, thread).pipe(provide)

      expect(taken.map((entry) => [entry._tag, entry.text])).toEqual([
        ["Heard", "[Ben] see you at 7"],
        ["Sent", "Reminder: dinner at 7"],
        ["Heard", "[Rosa] on my way"]
      ])
      expect(yield* ThreadFiles.waiting(session, thread).pipe(provide)).toBe(false)
      expect(yield* ThreadFiles.take(session, thread).pipe(provide)).toEqual([])
      expect(yield* ThreadFiles.activity(session, Thread.Name.make("brand-new-thread")).pipe(provide)).toEqual(
        Option.none()
      )
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
