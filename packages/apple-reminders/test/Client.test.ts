import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Fiber, FileSystem, Layer, Option, Path, Sink, Stream } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { TestClock } from "effect/testing"
import { File } from "eld/Paths"
import * as Client from "../src/Client.ts"
import * as Helper from "../src/Helper.ts"
import * as Wire from "../src/Wire.ts"
import { makeFakeBuildSpawner, makeHome } from "./helpers.ts"

const makeScript = (body: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "eld-reminders-test-" })
    const script = File.make(path.join(dir, "fake-helper"))
    const record = path.join(dir, "record.json")

    yield* fs.writeFileString(script, `#!/usr/bin/env node\nconst RECORD = ${JSON.stringify(record)};\n${body}\n`)
    yield* fs.chmod(script, 0o755)

    return { script, record }
  })

const runWithStderr = (stderrPayload: string, exitCode: number) =>
  makeScript(`process.stderr.write(${JSON.stringify(stderrPayload)} + "\\n"); process.exit(${exitCode});`).pipe(
    Effect.map(({ script }) => Client.make(script))
  )

const sampleReminder = {
  id: "rem-1",
  list: "Eld",
  title: "Renew passport",
  notes: "Bring two photos",
  due: "2026-05-01",
  priority: "high",
  completed: false
}

const fullResponder = `
const fs = require("node:fs");
const args = process.argv.slice(2);
const sub = args[0];
const idx = args.indexOf("--input-path");
const inputPath = idx !== -1 ? args[idx + 1] : null;
const mode = inputPath ? fs.statSync(inputPath).mode & 0o777 : null;
const input = inputPath ? JSON.parse(fs.readFileSync(inputPath, "utf8")) : null;
fs.writeFileSync(RECORD, JSON.stringify({ args, input, mode, inputPath }));

const replies = {
  authorize: () => ({ status: "fullAccess", granted: true }),
  lists: () => ({ lists: ["Eld", "Groceries"] }),
  list: () => ({ list: input.list, reminders: [${JSON.stringify(sampleReminder)}] }),
  add: () => ({ id: "rem-new", list: input.list, title: input.title, notes: input.notes ?? null, due: input.due ?? null, priority: input.priority ?? "none", completed: false }),
  update: () => ({ id: input.id, list: input.list, title: input.title ?? "Unchanged", notes: input.notes ?? null, priority: input.priority ?? "none", completed: false }),
  complete: () => ({ id: input.id, list: input.list, title: "Renew passport", priority: "high", completed: input.completed }),
  remove: () => ({ id: input.id })
};
process.stdout.write(JSON.stringify(replies[sub]()) + "\\n");
`

describe("Client", () => {
  it.live("runs every command via scoped 0600 --input-path without leaking content to argv", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const { script, record } = yield* makeScript(fullResponder)
      const layer = Client.make(script)

      const auth = yield* Effect.flatMap(Client.Client, (c) => c.authorize).pipe(Effect.provide(layer))

      expect(auth).toEqual({ status: "fullAccess", granted: true })

      const lists = yield* Effect.flatMap(Client.Client, (c) => c.lists).pipe(Effect.provide(layer))

      expect(lists).toEqual({ lists: ["Eld", "Groceries"] })

      const listing = yield* Effect.flatMap(
        Client.Client,
        (c) => c.list({ list: Wire.ListName.make("Eld") })
      ).pipe(Effect.provide(layer))

      expect(listing.reminders).toHaveLength(1)

      const added = yield* Effect.flatMap(
        Client.Client,
        (c) =>
          c.add({
            list: Wire.ListName.make("Eld"),
            title: Wire.Title.make("Confidential errand"),
            notes: Wire.Notes.make("Private note"),
            due: Wire.Due.make("2026-05-02"),
            priority: "medium"
          })
      ).pipe(Effect.provide(layer))

      expect(added.id).toBe("rem-new")

      const addRecord = JSON.parse(yield* fs.readFileString(record))

      expect(addRecord.mode).toBe(0o600)
      expect(addRecord.args.join(" ")).not.toContain("Confidential")
      expect(addRecord.args.join(" ")).not.toContain("Private note")
      expect(yield* fs.exists(addRecord.inputPath)).toBe(false)

      const updated = yield* Effect.flatMap(
        Client.Client,
        (c) => c.update({ list: Wire.ListName.make("Eld"), id: Wire.ReminderId.make("rem-1"), notes: null })
      ).pipe(Effect.provide(layer))

      expect(updated.notes).toBeNull()

      const completed = yield* Effect.flatMap(
        Client.Client,
        (c) =>
          c.complete({
            list: Wire.ListName.make("Eld"),
            id: Wire.ReminderId.make("rem-1"),
            completed: Wire.Completed.make(true)
          })
      ).pipe(Effect.provide(layer))

      expect(completed.completed).toBe(true)

      const removed = yield* Effect.flatMap(
        Client.Client,
        (c) => c.remove({ list: Wire.ListName.make("Eld"), id: Wire.ReminderId.make("rem-1") })
      ).pipe(Effect.provide(layer))

      expect(removed).toEqual({ id: "rem-1" })
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("fails with NotBuilt when the helper binary is missing", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "eld-reminders-missing-" })
      const missing = File.make(path.join(dir, "does-not-exist"))

      const error = yield* Effect.flatMap(Client.Client, (c) => c.lists).pipe(
        Effect.provide(Client.make(missing)),
        Effect.flip
      )

      expect(error.reason._tag).toBe("NotBuilt")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("maps structured stderr codes (including after macOS diagnostic noise) to typed error reasons", () =>
    Effect.gen(function*() {
      const perm = yield* runWithStderr(
        `CoreData: notice: store loaded\n${JSON.stringify({ code: "permission_denied" })}`,
        2
      )

      expect((yield* Effect.flatMap(Client.Client, (c) => c.lists).pipe(Effect.provide(perm), Effect.flip)).reason._tag)
        .toBe("PermissionDenied")

      const missingList = yield* runWithStderr(JSON.stringify({ code: "list_not_found" }), 3)

      const listErr = yield* Effect.flatMap(
        Client.Client,
        (c) => c.list({ list: Wire.ListName.make("Missing") })
      ).pipe(Effect.provide(missingList), Effect.flip)

      expect(listErr.reason._tag).toBe("ListNotFound")
      expect(listErr.message).toContain("Missing")

      const missingRem = yield* runWithStderr(JSON.stringify({ code: "reminder_not_found" }), 3)

      const remErr = yield* Effect.flatMap(
        Client.Client,
        (c) => c.remove({ list: Wire.ListName.make("Eld"), id: Wire.ReminderId.make("rem-404") })
      ).pipe(Effect.provide(missingRem), Effect.flip)

      expect(remErr.reason._tag).toBe("ReminderNotFound")

      const badInput = yield* runWithStderr(JSON.stringify({ code: "invalid_input", detail: "bad due date" }), 4)

      const inputErr = yield* Effect.flatMap(
        Client.Client,
        (c) => c.list({ list: Wire.ListName.make("Eld") })
      ).pipe(Effect.provide(badInput), Effect.flip)

      expect(inputErr.reason._tag).toBe("InvalidInput")
      expect(inputErr.message).toContain("bad due date")

      const crash = yield* runWithStderr("unexpected crash", 9)

      const crashErr = yield* Effect.flatMap(Client.Client, (c) => c.lists).pipe(Effect.provide(crash), Effect.flip)

      expect(crashErr.reason._tag).toBe("HelperFailed")
      expect(crashErr.message).toContain("9")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("fails with HelperFailed(output) without leaking reminder content on malformed stdout", () =>
    Effect.gen(function*() {
      const { script } = yield* makeScript(
        `process.stdout.write(JSON.stringify({ list: "Eld", reminders: [{ title: "Top secret text" }] }) + "\\n");`
      )

      const error = yield* Effect.flatMap(
        Client.Client,
        (c) => c.list({ list: Wire.ListName.make("Eld") })
      ).pipe(Effect.provide(Client.make(script)), Effect.flip)

      expect(error.reason._tag).toBe("HelperFailed")
      expect(error.message).not.toContain("Top secret text")
      expect(String(error.reason)).not.toContain("Top secret text")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("fails with TimedOut when the helper hangs past its timeout", () =>
    Effect.gen(function*() {
      const hangingHandle = ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: Effect.never,
        isRunning: Effect.succeed(true),
        kill: () => Effect.void,
        stdin: Sink.drain,
        stdout: Stream.never,
        stderr: Stream.never,
        all: Stream.never,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void)
      })

      const spawner = Layer.succeed(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make(() => Effect.succeed(hangingHandle))
      )

      const fs = FileSystem.layerNoop({ exists: () => Effect.succeed(true) })
      const clientLayer = Client.make(File.make("/tmp/hanging-helper")).pipe(Layer.provide(Layer.merge(spawner, fs)))

      const fiber = yield* Effect.flatMap(Client.Client, (c) => c.lists).pipe(
        Effect.provide(clientLayer),
        Effect.flip,
        Effect.forkChild
      )

      yield* TestClock.adjust("31 seconds")

      expect((yield* Fiber.join(fiber)).reason._tag).toBe("TimedOut")
    }))
})

describe("Helper", () => {
  it.live("resolves default path outside eld root, honors override, and builds/codesigns atomically", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const { home, layer } = yield* makeHome()

      const resolvedDefault = yield* Helper.resolvePath(Option.none()).pipe(Effect.provide(layer))

      expect(resolvedDefault.startsWith(home.root)).toBe(false)
      expect(resolvedDefault).toBe(path.join(home.cwd, ".local", "libexec", "eld-apple-reminders"))

      const custom = File.make("/opt/custom/eld-apple-reminders")

      expect(yield* Helper.resolvePath(Option.some(custom)).pipe(Effect.provide(layer))).toBe(custom)

      const target = File.make(path.join(home.cwd, "libexec", "eld-apple-reminders"))
      const invocations: Array<{ readonly program: string; readonly args: ReadonlyArray<string> }> = []

      yield* Helper.build(target).pipe(Effect.provide(makeFakeBuildSpawner(fs, invocations)))

      expect(invocations.map((each) => each.program)).toEqual(["swiftc", "codesign"])
      expect(invocations[0]?.args.some((arg) => arg.endsWith("swift/Info.plist"))).toBe(true)
      expect(invocations[0]?.args.some((arg) => arg.endsWith("swift/Codec.swift"))).toBe(true)
      expect(invocations[0]?.args.some((arg) => arg.endsWith("swift/main.swift"))).toBe(true)
      expect(invocations[1]?.args).toContain("dev.eld.apple-reminders")
      expect(yield* fs.readFileString(target)).toBe("built-binary")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
