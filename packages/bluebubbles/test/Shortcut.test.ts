import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Ref } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { Thread } from "eld"
import * as Config from "../src/Config.ts"
import * as Shortcut from "../src/Shortcut.ts"
import * as Wire from "../src/Wire.ts"
import { fakeShortcuts } from "./fakeShortcuts.ts"

const shortcut = Config.ShortcutName.make("send a text")

const withShortcuts = (exitCode: number) =>
  Effect.gen(function*() {
    const fake = yield* fakeShortcuts(exitCode)

    const { send } = yield* Shortcut.make(shortcut).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, fake.spawner)
    )

    return { send: (chat: string, text: string) => send(Wire.ChatGuid.make(chat), Thread.Text.make(text)), fake }
  })

const sending = (chat: string, text: string) =>
  Effect.gen(function*() {
    const { send, fake } = yield* withShortcuts(0)

    yield* send(chat, text)

    return yield* Ref.get(fake.runs)
  }).pipe(Effect.provide(NodeServices.layer))

const failing = (exitCode: number, chat: string) =>
  Effect.gen(function*() {
    const { send, fake } = yield* withShortcuts(exitCode)
    const error = yield* send(chat, "hello").pipe(Effect.flip)

    return { error, runs: yield* Ref.get(fake.runs) }
  }).pipe(Effect.provide(NodeServices.layer))

describe("Shortcut", () => {
  it.effect("runs the shortcut with the person's handle and the text, as plain text", () =>
    Effect.gen(function*() {
      const runs = yield* sending("iMessage;-;Jeffrey@Example.com", "**hi** there")

      expect(runs.map(({ program, args, input }) => ({ program, args: args.slice(0, 3), input }))).toEqual([
        {
          program: "/usr/bin/shortcuts",
          args: ["run", "send a text", "--input-path"],
          input: { to: "jeffrey@example.com", text: "hi there" }
        }
      ])
    }))

  it.effect("removes the input file once the shortcut has run", () =>
    Effect.gen(function*() {
      const runs = yield* sending("any;-;+15551234567", "hello")
      const file = runs[0]?.args.at(-1) ?? ""
      const fs = yield* FileSystem.FileSystem

      expect(file).not.toBe("")
      expect(yield* fs.exists(file)).toBe(false)
    }).pipe(Effect.provide(NodeServices.layer)))

  it.effect("runs once for each part of a long text", () =>
    Effect.gen(function*() {
      const long = Array.from({ length: 600 }, (_, index) => `word${index}`).join(" ")
      const runs = yield* sending("any;-;+15551234567", long)

      expect(runs.length).toBeGreaterThan(1)
      expect(runs.map((run) => run.input.text).join(" ")).toBe(long)
    }))

  it.effect("fails with the exit code when the shortcut fails", () =>
    Effect.gen(function*() {
      const { error } = yield* failing(1, "any;-;+15551234567")

      expect(error.message).toContain("exit code 1")
    }))

  it.effect("refuses a chat that isn't with one person, without running anything", () =>
    Effect.gen(function*() {
      const { error, runs } = yield* failing(0, "iMessage;+;chat123")

      expect(error.message).toContain("isn't a direct chat")
      expect(runs).toEqual([])
    }))
})
