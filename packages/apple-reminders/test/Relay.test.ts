import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import {
  Clock,
  Console,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Latch,
  Layer,
  Option,
  Path,
  Ref,
  Schema
} from "effect"
import { Command } from "effect/cli"
import { FetchHttpClient } from "effect/http"
import { Rpc, RpcClient, RpcGroup } from "effect/rpc"
import { Extension, Settings } from "eld"
import { Home } from "eld/Home"
import { File } from "eld/Paths"
import * as Relay from "eld/Relay"
import * as Signal from "eld/Signal/Signal"
import { fileURLToPath } from "node:url"
import { appleReminders } from "../src/Cli.ts"
import * as Client from "../src/Client.ts"
import * as Config from "../src/Config.ts"
import sensor from "../src/eld.ts"
import * as Errors from "../src/Errors.ts"
import * as OwnWrites from "../src/OwnWrites.ts"
import * as Protocol from "../src/Protocol.ts"
import * as Tools from "../src/Tools.ts"
import * as Wire from "../src/Wire.ts"
import { makeFakeBuildSpawner, makeHome } from "./helpers.ts"

const eldModule = fileURLToPath(new URL("../src/eld.ts", import.meta.url))

const services = Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer)

const statefulHelper = `
const fs = require("node:fs");
const args = process.argv.slice(2);
const sub = args[0];
const idx = args.indexOf("--input-path");
const inputPath = idx !== -1 ? args[idx + 1] : null;
const input = inputPath ? JSON.parse(fs.readFileSync(inputPath, "utf8")) : null;
const state = JSON.parse(fs.readFileSync(STATE, "utf8"));
state.calls.push({ sub, input });

const fail = (code, detail) => {
  fs.writeFileSync(STATE, JSON.stringify(state));
  process.stderr.write(JSON.stringify(detail ? { code, detail } : { code }) + "\\n");
  process.exit(1);
};

if (state.failNext) {
  const err = state.failNext;
  state.failNext = null;
  fail(err.code, err.detail);
}

let reply;
if (sub === "authorize") {
  reply = { status: "fullAccess", granted: true };
} else if (sub === "lists") {
  reply = { lists: state.allLists };
} else if (sub === "list") {
  const items = state.reminders.filter((r) => r.list === input.list && (input.includeCompleted || !r.completed));
  reply = { list: input.list, reminders: items };
} else if (sub === "add") {
  const created = {
    id: "rem-" + (state.nextId++),
    list: input.list,
    title: input.title,
    notes: input.notes ?? null,
    url: input.url ?? null,
    due: input.due ?? null,
    priority: input.priority ?? "none",
    completed: false
  };
  state.reminders.push(created);
  reply = created;
} else if (sub === "update") {
  const item = state.reminders.find((r) => r.id === input.id && r.list === input.list);
  if (!item) fail("reminder_not_found");
  if ("title" in input) item.title = input.title;
  if ("notes" in input) item.notes = input.notes;
  if ("url" in input) item.url = input.url;
  if ("due" in input) item.due = input.due;
  if ("priority" in input) item.priority = input.priority;
  reply = item;
} else if (sub === "complete") {
  const item = state.reminders.find((r) => r.id === input.id && r.list === input.list);
  if (!item) fail("reminder_not_found");
  item.completed = input.completed;
  reply = item;
} else if (sub === "remove") {
  const at = state.reminders.findIndex((r) => r.id === input.id && r.list === input.list);
  if (at === -1) fail("reminder_not_found");
  state.reminders.splice(at, 1);
  reply = { id: input.id };
} else {
  fail("invalid_input", "unknown subcommand");
}

fs.writeFileSync(STATE, JSON.stringify(state));
process.stdout.write(JSON.stringify(reply) + "\\n");
`

const HelperStateSchema = Schema.Struct({
  allLists: Schema.Array(Schema.String),
  reminders: Schema.Array(Wire.Reminder),
  calls: Schema.Array(Schema.Struct({ sub: Schema.String, input: Schema.Json })),
  nextId: Schema.Int,
  failNext: Schema.NullOr(Schema.Struct({ code: Schema.String, detail: Schema.optionalKey(Schema.String) }))
})

const HelperStateJson = Schema.fromJsonString(HelperStateSchema)

const makeHelper = () =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "eld-reminders-relay-" })
    const script = File.make(path.join(dir, "fake-helper"))
    const stateFile = path.join(dir, "state.json")

    const initial: typeof HelperStateSchema.Encoded = {
      allLists: ["Eld", "Groceries", "Personal"],
      reminders: [
        {
          id: "rem-1",
          list: "Eld",
          title: "Renew passport",
          notes: "Bring two photos",
          url: null,
          due: "2026-12-20",
          priority: "high",
          completed: false
        },
        {
          id: "rem-2",
          list: "Eld",
          title: "Old done item",
          notes: null,
          url: null,
          due: null,
          priority: "none",
          completed: true
        },
        {
          id: "rem-3",
          list: "Personal",
          title: "Private secret",
          notes: null,
          url: null,
          due: null,
          priority: "none",
          completed: false
        }
      ],
      calls: [],
      nextId: 10,
      failNext: null
    }

    yield* fs.writeFileString(stateFile, JSON.stringify(initial))
    yield* fs.writeFileString(
      script,
      `#!/usr/bin/env node\nconst STATE = ${JSON.stringify(stateFile)};\n${statefulHelper}`
    )
    yield* fs.chmod(script, 0o755)

    const readState = () => fs.readFileString(stateFile).pipe(Effect.flatMap(Schema.decodeEffect(HelperStateJson)))

    const failNext = (code: string, detail?: string) =>
      Effect.gen(function*() {
        const current = yield* readState()

        yield* fs.writeFileString(
          stateFile,
          yield* Schema.encodeEffect(HelperStateJson)({
            ...current,
            failNext: detail === undefined ? { code } : { code, detail }
          })
        )
      })

    return { script, readState, failNext }
  })

const settingsFor = (helper: File, lists: ReadonlyArray<string> = ["Eld", "Groceries"]) =>
  Option.some(
    JSON.stringify({
      sessions: {},
      packages: {
        "apple-reminders": {
          module: eldModule,
          config: { lists, helper }
        }
      }
    })
  )

const relayedLayer = Protocol.Reminders.layer.pipe(Layer.provide(Relay.protocol))

const runRelayedCli = (args: ReadonlyArray<string>, homeLayer: Layer.Layer<Home>, helper: File) =>
  Effect.gen(function*() {
    const lines: Array<string> = []

    const capture = Layer.succeed(Console.Console, {
      ...console,
      log: (...parts: ReadonlyArray<string>) => lines.push(parts.join(" "))
    })

    const env = Layer.mergeAll(relayedLayer, Client.authorizer(helper)).pipe(
      Layer.provideMerge(homeLayer),
      Layer.provideMerge(capture)
    )

    yield* Command.runWith(appleReminders, { version: "0.0.0", renderErrors: false })(args).pipe(Effect.provide(env))

    return lines.join("\n")
  })

const reasonTag = <E>(error: E): string => (error instanceof Errors.AppleRemindersError ? error.reason._tag : "")

describe("Apple Reminders daemon relay", () => {
  it.live("routes CLI reads and agent tool reads/writes through eld.sock, preserving allowlist and own-write suppression", () =>
    Effect.gen(function*() {
      const { script, readState } = yield* makeHelper()
      const { home, layer: homeLayer } = yield* makeHome(settingsFor(script))

      yield* Relay.serve(Effect.void).pipe(Effect.provideService(Home, home))

      const cliLists = JSON.parse(yield* runRelayedCli(["lists"], homeLayer, script))

      expect(cliLists).toEqual({ lists: ["Eld", "Groceries", "Personal"] })

      const cliList = JSON.parse(yield* runRelayedCli(["list"], homeLayer, script))

      expect(cliList.lists).toEqual(["Eld", "Groceries"])
      expect(cliList.reminders.map((each: { readonly id: string }) => each.id)).toEqual(["rem-1"])

      const cliVerify = JSON.parse(yield* runRelayedCli(["verify"], homeLayer, script))

      expect(cliVerify).toEqual({
        ok: true,
        lists: [
          { list: "Eld", openCount: 1 },
          { list: "Groceries", openCount: 0 }
        ]
      })

      const toolEnv = relayedLayer.pipe(Layer.provideMerge(homeLayer))

      const added = JSON.parse(
        yield* Tools.add({ title: "Buy milk", list: "Groceries", priority: "medium" }).pipe(Effect.provide(toolEnv))
      )

      expect(added).toMatchObject({ id: "rem-10", list: "Groceries", title: "Buy milk", priority: "medium" })

      const updated = JSON.parse(
        yield* Tools.update({ id: "rem-10", list: "Groceries", title: "Buy oat milk", notes: null }).pipe(
          Effect.provide(toolEnv)
        )
      )

      expect(updated).toMatchObject({ id: "rem-10", list: "Groceries", title: "Buy oat milk", notes: null })

      const completed = JSON.parse(
        yield* Tools.complete({ id: "rem-10", list: "Groceries" }).pipe(Effect.provide(toolEnv))
      )

      expect(completed).toMatchObject({ id: "rem-10", completed: true })

      const listedWithCompleted = JSON.parse(
        yield* Tools.list({ list: "Groceries", includeCompleted: true }).pipe(Effect.provide(toolEnv))
      )

      expect(listedWithCompleted.reminders.map((each: { readonly id: string }) => each.id)).toEqual(["rem-10"])

      const removed = JSON.parse(
        yield* Tools.remove({ id: "rem-10", list: "Groceries" }).pipe(Effect.provide(toolEnv))
      )

      expect(removed).toEqual({ id: "rem-10" })

      const storage = yield* Extension.storage(Config.NAME).pipe(Effect.provide(homeLayer))
      const markers = yield* OwnWrites.all(storage)

      expect(markers.map((marker) => [marker.id, marker.action])).toEqual([
        ["rem-10", "added"],
        ["rem-10", "updated"],
        ["rem-10", "completed"]
      ])

      const state = yield* readState()

      expect(state.calls.some((call) => call.sub === "add")).toBe(true)
      expect(state.calls.some((call) => call.sub === "remove")).toBe(true)
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("enforces list allowlist and input validation inside the daemon without touching the helper", () =>
    Effect.gen(function*() {
      const { script, readState } = yield* makeHelper()
      const { home, layer: homeLayer } = yield* makeHome(settingsFor(script))

      yield* Relay.serve(Effect.void).pipe(Effect.provideService(Home, home))

      const toolEnv = relayedLayer.pipe(Layer.provideMerge(homeLayer))

      const cliRefused = yield* runRelayedCli(["list", "--list", "Personal"], homeLayer, script).pipe(Effect.flip)

      expect(reasonTag(cliRefused)).toBe("ListNotAllowed")

      const toolRefused = yield* Tools.add({ title: "Sneak", list: "Personal" }).pipe(
        Effect.provide(toolEnv),
        Effect.flip
      )

      expect(reasonTag(toolRefused)).toBe("ListNotAllowed")

      const directRpcRefused = yield* Effect.flatMap(
        RpcClient.make(Protocol.Rpcs),
        (client) => client["apple-reminders/list"]({ list: Wire.ListName.make("Personal") })
      ).pipe(
        Effect.scoped,
        Effect.provide(Relay.protocol),
        Effect.provideService(Home, home),
        Effect.flip
      )

      expect(reasonTag(directRpcRefused)).toBe("ListNotAllowed")

      const rawList = RpcGroup.make(
        Rpc.make("list", {
          payload: Schema.Json,
          success: Schema.Json
        })
      ).prefix("apple-reminders/")

      const invalidPayload = yield* Effect.flatMap(
        RpcClient.make(rawList),
        (client) => client["apple-reminders/list"]({ list: "" })
      ).pipe(
        Effect.scoped,
        Effect.provide(Relay.protocol),
        Effect.provideService(Home, home),
        Effect.exit
      )

      expect(Exit.isFailure(invalidPayload)).toBe(true)

      const state = yield* readState()

      expect(state.calls).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("preserves structured helper errors across the daemon relay", () =>
    Effect.gen(function*() {
      const { script, failNext } = yield* makeHelper()
      const { home, layer: homeLayer } = yield* makeHome(settingsFor(script))
      const toolEnv = relayedLayer.pipe(Layer.provideMerge(homeLayer))

      yield* Relay.serve(Effect.void).pipe(Effect.provideService(Home, home))

      yield* failNext("permission_denied")

      const denied = yield* Tools.list({}).pipe(Effect.provide(toolEnv), Effect.flip)

      expect(reasonTag(denied)).toBe("PermissionDenied")

      const missing = yield* Tools.remove({ id: "rem-999" }).pipe(Effect.provide(toolEnv), Effect.flip)

      expect(reasonTag(missing)).toBe("ReminderNotFound")
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("fails clearly when the daemon is unavailable while keeping build and authorize working locally", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const { script } = yield* makeHelper()
      const { layer: homeLayer } = yield* makeHome(settingsFor(script))
      const toolEnv = relayedLayer.pipe(Layer.provideMerge(homeLayer))

      const cliUnavailable = yield* runRelayedCli(["list"], homeLayer, script).pipe(Effect.flip)

      expect(cliUnavailable._tag).toBe("RpcClientError")
      expect(cliUnavailable.message).toContain("eld start")

      const cliVerifyUnavailable = yield* runRelayedCli(["verify"], homeLayer, script).pipe(Effect.flip)

      expect(cliVerifyUnavailable._tag).toBe("RpcClientError")

      const toolUnavailable = yield* Tools.add({ title: "Offline task" }).pipe(Effect.provide(toolEnv), Effect.flip)

      expect(toolUnavailable._tag).toBe("RpcClientError")
      expect(toolUnavailable.message).toContain("eld start")

      const authOut = JSON.parse(yield* runRelayedCli(["authorize"], homeLayer, script))

      expect(authOut).toEqual({ status: "fullAccess", granted: true })

      const buildOut = JSON.parse(
        yield* runRelayedCli(["build"], homeLayer, script).pipe(Effect.provide(makeFakeBuildSpawner(fs)))
      )

      expect(buildOut).toEqual({ helper: script })
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("daemon sensor polls directly without relay recursion and suppresses relayed writes without duplicate signals", () =>
    Effect.gen(function*() {
      const { script, readState } = yield* makeHelper()
      const { home, layer: homeLayer } = yield* makeHome(settingsFor(script, ["Eld"]))
      const storage = yield* Extension.storage(Config.NAME).pipe(Effect.provide(homeLayer))
      const emitted = yield* Ref.make<ReadonlyArray<Signal.Draft>>([])
      const firstPollDone = yield* Latch.make(false)
      const allowSecondPoll = yield* Latch.make(false)
      const secondPollDone = yield* Latch.make(false)
      const pollInterval = 5
      let sleeps = 0

      const realClock = yield* Clock.Clock

      const steppingClock = Clock.Clock.of({
        currentTimeMillisUnsafe: () => realClock.currentTimeMillisUnsafe(),
        currentTimeMillis: realClock.currentTimeMillis,
        currentTimeNanosUnsafe: () => realClock.currentTimeNanosUnsafe(),
        currentTimeNanos: realClock.currentTimeNanos,
        monotonicTimeNanosUnsafe: () => realClock.monotonicTimeNanosUnsafe(),
        monotonicTimeNanos: realClock.monotonicTimeNanos,
        sleep: Effect.fn("Clock.sleep")(function*(duration) {
          if (!Duration.equals(duration, Duration.minutes(pollInterval))) {
            return yield* realClock.sleep(duration)
          }

          sleeps += 1

          if (sleeps === 1) {
            yield* firstPollDone.open
            yield* allowSecondPoll.await
          } else {
            yield* secondPollDone.open

            return yield* Effect.never
          }
        })
      })

      const sensing: Extension.Sensing = {
        storage,
        emit: (draft) =>
          Ref.update(emitted, (all) => [...all, draft]).pipe(
            Effect.as({ ...draft, id: Signal.Id.make(`${draft.at}-a`) })
          ),
        cancel: () => Effect.void
      }

      const rawConfig = Settings.ExtensionConfig.make({ lists: ["Eld"], pollEvery: pollInterval, helper: script })

      const watchFiber = yield* sensor.run(rawConfig, sensing).pipe(
        Effect.provideService(Clock.Clock, steppingClock),
        Effect.provide(homeLayer),
        Effect.forkChild
      )

      yield* firstPollDone.await

      yield* Relay.serve(Effect.void).pipe(Effect.provideService(Home, home))

      const toolEnv = relayedLayer.pipe(Layer.provideMerge(homeLayer))
      const added = JSON.parse(yield* Tools.add({ title: "Relayed task" }).pipe(Effect.provide(toolEnv)))

      yield* Tools.complete({ id: added.id }).pipe(Effect.provide(toolEnv))

      yield* allowSecondPoll.open
      yield* secondPollDone.await
      yield* Fiber.interrupt(watchFiber)

      const state = yield* readState()

      expect(state.calls.map((call) => call.sub)).toEqual(["list", "add", "complete", "list"])
      expect(yield* Ref.get(emitted)).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(services)))
})
