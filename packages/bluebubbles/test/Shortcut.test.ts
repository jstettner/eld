import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Ref } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { Thread } from "eld"
import * as Config from "../src/Config.ts"
import * as Outbound from "../src/Outbound.ts"
import * as Shortcut from "../src/Shortcut.ts"
import * as Wire from "../src/Wire.ts"
import { fakeShortcuts } from "./fakeShortcuts.ts"

const shortcut = Config.ShortcutName.make("send a text")

const directTarget = (handle: string) =>
  Outbound.Target.cases.Direct.make({
    chat: Wire.ChatGuid.make(`iMessage;-;${handle}`),
    to: Config.Handle.make(handle)
  })

const groupTarget = (chat: string, recipients: readonly [string, ...Array<string>]) => {
  const [first, ...rest] = recipients

  return Outbound.Target.cases.Group.make({
    chat: Wire.ChatGuid.make(chat),
    recipients: [Config.Handle.make(first), ...rest.map((each) => Config.Handle.make(each))]
  })
}

const withShortcuts = (exitCode: number) =>
  Effect.gen(function*() {
    const fake = yield* fakeShortcuts(exitCode)

    const { send } = yield* Shortcut.make(shortcut).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, fake.spawner)
    )

    return { send: (target: Outbound.Target, text: string) => send(target, Thread.Text.make(text)), fake }
  })

const sending = (target: Outbound.Target, text: string) =>
  Effect.gen(function*() {
    const { send, fake } = yield* withShortcuts(0)

    yield* send(target, text)

    return yield* Ref.get(fake.runs)
  }).pipe(Effect.provide(NodeServices.layer))

const failing = (exitCode: number, target: Outbound.Target) =>
  Effect.gen(function*() {
    const { send, fake } = yield* withShortcuts(exitCode)
    const error = yield* send(target, "hello").pipe(Effect.flip)

    return { error, runs: yield* Ref.get(fake.runs) }
  }).pipe(Effect.provide(NodeServices.layer))

describe("Shortcut", () => {
  it.effect("runs the shortcut with a direct handle and the text, as plain text", () =>
    Effect.gen(function*() {
      const runs = yield* sending(directTarget("ben@example.com"), "**hi** there")

      expect(runs.map(({ program, args, input }) => ({ program, args: args.slice(0, 3), input }))).toEqual([
        {
          program: "/usr/bin/shortcuts",
          args: ["run", "send a text", "--input-path"],
          input: { to: "ben@example.com", text: "hi there" }
        }
      ])
    }))

  it.effect("runs the shortcut with an array of handles for a group chat", () =>
    Effect.gen(function*() {
      const runs = yield* sending(
        groupTarget("iMessage;+;chat123", ["+15551234567", "+15557654321"]),
        "dinner at **7**"
      )

      expect(runs.map(({ program, args, input }) => ({ program, args: args.slice(0, 3), input }))).toEqual([
        {
          program: "/usr/bin/shortcuts",
          args: ["run", "send a text", "--input-path"],
          input: { to: ["+15551234567", "+15557654321"], text: "dinner at 7" }
        }
      ])
    }))

  it.effect("removes the input file once the shortcut has run", () =>
    Effect.gen(function*() {
      const runs = yield* sending(directTarget("+15551234567"), "hello")
      const file = runs[0]?.args.at(-1) ?? ""
      const fs = yield* FileSystem.FileSystem

      expect(file).not.toBe("")
      expect(yield* fs.exists(file)).toBe(false)
    }).pipe(Effect.provide(NodeServices.layer)))

  it.effect("runs once for each part of a long text", () =>
    Effect.gen(function*() {
      const long = Array.from({ length: 600 }, (_, index) => `word${index}`).join(" ")
      const runs = yield* sending(directTarget("+15551234567"), long)

      expect(runs.length).toBeGreaterThan(1)
      expect(runs.map((run) => run.input.text).join(" ")).toBe(long)
    }))

  it.effect("fails with the exit code when the shortcut fails", () =>
    Effect.gen(function*() {
      const { error } = yield* failing(1, directTarget("+15551234567"))

      expect(error.message).toContain("exit code 1")
    }))
})
