import { describe, expect, it } from "@effect/vitest"
import { fixtureRepo, lintRepo } from "./fixtureRepo.ts"

const lint = (root: string): ReadonlyMap<string, ReadonlyArray<string>> =>
  new Map(
    Array.from(lintRepo(root), ([path, diagnostics]) => [
      path,
      // Unused-directive diagnostics carry no code.
      diagnostics.flatMap(({ code, message }) => code === undefined ? [message] : code.startsWith("eld(") ? [code] : [])
    ])
  )

const source = {
  "packages/core/src/Route/Route.ts": `
export const SENTINEL_MODEL = "eld/auto"
export const SESSION_HEADER = "x-session-id"
export const isSentinel = (model: string): boolean => model === SENTINEL_MODEL
`,
  "packages/inference/src/Upstream/Upstream.ts": `
export interface Implementation {
  readonly baseUrl: string
}
export const UPSTREAMS = ["openrouter"] as const
export const implementations: Readonly<Record<string, Implementation>> = {
  openrouter: { baseUrl: "https://upstream.example" }
}
`
}

const coreImports = `import { Route } from "@eld/core"
import { expect, it } from "@effect/vitest"
`

const inferenceImports = `import { Upstream } from "@eld/inference"
import { expect, it } from "@effect/vitest"
`

const fixed = {
  "packages/core/test/Route/Input.test.ts": `${coreImports}
it("routes the sentinel", () => {
  expect(Route.isRouted(Route.resolve({ model: Route.SENTINEL_MODEL }))).toBe(true)
})
`,
  "packages/core/test/Route/Dummy.test.ts": `${coreImports}
it("passes any other model through", () => {
  expect(Route.isRouted(Route.resolve({ model: "test/dummy-model" }))).toBe(false)
})
`,
  "packages/core/test/Route/Behaviour.test.ts": `${coreImports}
it("lists only sentinels", () => {
  expect(Route.models.data.length).toBeGreaterThan(0)
  expect(Route.models.data.every((model) => Route.isSentinel(model.id))).toBe(true)
})
`,
  "packages/core/test/Route/Wire.test.ts": `${coreImports}
it("never echoes the client's session", () => {
  // oxlint-disable-next-line eld/no-restated-constant -- wire contract: clients read the x-session-id response header
  expect(Route.responseHeaders(explicit)).not.toHaveProperty("x-session-id")
})
`,
  "packages/inference/test/Upstream/Upstream.test.ts": `${inferenceImports}
it("has an implementation for every upstream", () => {
  expect(Object.keys(Upstream.implementations).toSorted()).toEqual([...Upstream.UPSTREAMS].toSorted())
})
`,
  "packages/inference/src/Upstream/OpenRouter.ts": `import { Config, Context, Effect, Layer } from "effect"
import type { Implementation } from "./Upstream.ts"

export class OpenRouter extends Context.Service<OpenRouter, Implementation>()("OpenRouter") {}

export const layer = Layer.effect(
  OpenRouter,
  Effect.gen(function*() {
    const baseUrl = yield* Config.string("OPENROUTER_BASE_URL")
    return { baseUrl }
  })
)
`,
  "packages/core/src/Trace/Call.ts": `import { Option } from "effect"
import type { ModelCall } from "./ModelCall.ts"

export const callOf = (model: string, node: Option.Option<number>): ModelCall => ({ model, node: Option.getOrUndefined(node) })
`,
  "packages/core/src/Chat/Chat.ts": `import { Schema } from "effect"

export const Handle = Schema.String.pipe(Schema.brand("Handle"))

export const Chat = Schema.Struct({ with: Handle })
`,
  "packages/core/src/Chat/Lookup.ts": `import { Option } from "effect"

export const find = (key: Option.Option<string>): Option.Option<string> => key
`,
  "packages/core/src/Chat/ChatError.ts": `import { Schema } from "effect"

class Unreadable extends Schema.TaggedError<Unreadable>()("Unreadable", {}) {
  override get message(): string {
    return "can't be read"
  }
}

export class ChatError extends Schema.TaggedError<ChatError>()("ChatError", { reason: Schema.Union([Unreadable]) }) {
  override get message(): string {
    return this.reason.message
  }
}
`,
  "packages/core/src/Model/Model.ts": `import { Schema } from "effect"
import * as Ids from "../Ids.ts"

export const Model = Schema.Struct({ modelId: Ids.ModelId })
`,
  "packages/bluebubbles/src/Client.ts": `import { Effect, Schedule } from "effect"
import { HttpClient } from "effect/http"

export const make = Effect.map(
  HttpClient.HttpClient,
  (client) =>
    client.pipe(
      HttpClient.filterStatusOk,
      HttpClient.timeout("10 seconds"),
      HttpClient.retryTransient({ times: 2, schedule: Schedule.exponential("200 millis") })
    )
)
`,
  "packages/memory/src/extension.ts": `import { ManagedRuntime } from "effect"
import { services } from "./Layers.ts"
import { snapshot } from "./Memory.ts"

const runtime = ManagedRuntime.make(services)

export const load = () => runtime.runPromise(snapshot)
`,
  "packages/apple-reminders/src/Boundary.ts": `import { Extension } from "@eld/sdk"
import { File } from "eld/Paths"

export const allowed = [Extension.Name.make("apple-reminders"), File.make("/tmp/helper")]
`,
  "packages/session-app/src/Client.ts": `import { ChildProcess } from "effect/process"

export const run = () => ChildProcess.make("/usr/bin/open", [])
`,
  "packages/session-app/src/Relayed.ts": `import * as Relay from "eld/Relay"

export const call = Relay.call
`,
  "packages/session-app/src/eld.ts": `import { Extension } from "eld"
import * as Client from "./Client.ts"

export default Extension.sensor({ name: "session-app", config, run: Client.run })
`,
  "packages/session-app/src/extension.ts": `import { Extension } from "eld"
import * as Relayed from "./Relayed.ts"

export default function(pi) {
  const runtime = Extension.runtime(pi, Relayed.call)

  return runtime
}
`,
  "packages/core/src/Config/ConfigFile.ts": `import { Schema } from "effect"

const Name = Schema.String.pipe(Schema.brand("ConfigName"))

export const Config = Schema.fromJsonString(Schema.Struct({ name: Name }))
`
}

const flagged = (contents: string, ...expected: ReadonlyArray<string>) => ({ contents, expected })

const wrong = {
  "packages/core/src/Chat/Plain.ts": flagged(
    `import { Schema } from "effect"\nexport const Chat = Schema.Struct({ with: Schema.String })\n`,
    "eld(prefer-brand)"
  ),
  "packages/core/src/Chat/Maybe.ts": flagged(
    `export const find = (key?: string) => key\n`,
    "eld(no-undefined-in-signatures)"
  ),
  "packages/core/src/Chat/Coded.ts": flagged(
    `import { Schema } from "effect"\nexport class E extends Schema.TaggedError<E>()("E", { reason: Schema.Literals(["read", "write"]) }) {}\n`,
    "eld(reason-is-tagged-union)"
  ),
  "packages/core/src/Chat/Store.ts": flagged(
    `export class Store {}\n`,
    "eld(only-effect-classes)"
  ),
  "packages/memory/src/Bridge.ts": flagged(
    `import { Effect } from "effect"\nexport const run = (effect: Effect.Effect<string>) => Effect.runPromise(effect)\n`,
    "eld(no-run-outside-entry)"
  ),
  "packages/core/test/Route/RestatedInput.test.ts": flagged(
    `${coreImports}expect(Route.isRouted(Route.resolve({ model: "eld/auto" }))).toBe(true)\n`,
    "eld(no-restated-constant)"
  ),
  "packages/core/test/Route/RestatedExpectation.test.ts": flagged(
    `${coreImports}expect(Route.resolve(request).model).toBe("eld/auto")\n`,
    "eld(no-restated-constant)"
  ),
  "packages/core/test/Route/Circular.test.ts": flagged(
    `${coreImports}expect(Route.resolve(request).model).toBe(Route.SENTINEL_MODEL)\n`,
    "eld(no-constant-in-expectation)"
  ),
  "packages/core/test/Route/Pin.test.ts": flagged(
    `${coreImports}expect(Route.SENTINEL_MODEL).toBe("eld/auto")\n`,
    "eld(no-constant-pin)",
    "eld(no-restated-constant)"
  ),
  "packages/core/test/Route/UnreasonedDisable.test.ts": flagged(
    `${coreImports}// oxlint-disable-next-line eld/no-restated-constant\nexpect(Route.resolve(request).model).toBe("eld/auto")\n`,
    "eld(require-wire-contract-reason)"
  ),
  "packages/core/test/Route/UnusedDisable.test.ts": flagged(
    `${coreImports}// oxlint-disable-next-line eld/no-restated-constant -- wire contract: clients send it\nexpect(Route.resolve(request).model).toBe("test/dummy-model")\n`,
    "Unused oxlint-disable directive (no problems were reported)."
  ),
  "packages/inference/test/Upstream/Snapshot.test.ts": flagged(
    `${inferenceImports}expect(Object.keys(Upstream.implementations)).toEqual(["openrouter"])\n`,
    "eld(no-registry-snapshot)"
  ),
  "packages/inference/src/Upstream/StructLambda.ts": flagged(
    `import { Struct } from "effect"\nexport const build = Struct.lambda((config) => config)\n`,
    "eld(no-struct-lambda)"
  ),
  "packages/core/src/Trace/Mutable.ts": flagged(
    `import type { Types } from "effect"\nexport const call: Types.Mutable<ModelCall> = { model }\n`,
    "eld(no-types-mutable)"
  ),
  "packages/core/src/Model/PlainId.ts": flagged(
    `import { Schema } from "effect"\nexport const Model = Schema.Struct({ modelId: Schema.String })\n`,
    "eld(prefer-brand)",
    "eld(prefer-branded-id)"
  ),
  "packages/bluebubbles/src/Within.ts": flagged(
    `import { Effect } from "effect"\nimport { HttpClient } from "effect/http"\nexport const client = HttpClient.HttpClient\nexport const within = (call: Effect.Effect<string>) => call.pipe(Effect.retry({ times: 2 }))\n`,
    "eld(prefer-http-client-retry)"
  ),
  "packages/apple-reminders/src/Cross.ts": flagged(
    `import * as Note from "@eld/ontology/Note"\nexport const leak = Note\n`,
    "eld(package-boundaries)"
  ),
  "packages/session-app/src/RecursiveDaemon.ts": flagged(
    `import { Extension } from "eld"\nimport * as Relayed from "./Relayed.ts"\nexport default Extension.sensor({ name: "session-app", config, run: Relayed.call })\n`,
    "eld(daemon-relay-boundary)"
  ),
  "packages/session-app/src/DirectExtension.ts": flagged(
    `import { Extension } from "eld"\nimport * as Client from "./Client.ts"\nexport default function(pi) { return [Extension.runtime(pi, layer), Client.run] }\n`,
    "eld(daemon-relay-boundary)"
  ),
  "packages/core/src/Config/RawJson.ts": flagged(
    `import { Schema } from "effect"\nexport const raw = Schema.fromJsonString(Schema.Json)\n`,
    "eld(no-untyped-json)"
  ),
  "packages/core/src/Config/ParsedJson.ts": flagged(
    `export const parse = (text: string) => JSON.parse(text)\n`,
    "eld(no-untyped-json)"
  )
}

describe("eld rules together", () => {
  const diagnostics = lint(
    fixtureRepo({
      ...source,
      ...fixed,
      ...Object.fromEntries(Object.entries(wrong).map(([path, { contents }]) => [path, contents]))
    })
  )

  it.each(Object.keys({ ...source, ...fixed }))("report nothing on a recommended fix: %s", (path) => {
    expect(diagnostics.get(path) ?? []).toEqual([])
  })

  it.each(Object.entries(wrong))("report what each rule flags: %s", (path, { expected }) => {
    expect(diagnostics.get(path)?.toSorted()).toEqual(expected)
  })
})
