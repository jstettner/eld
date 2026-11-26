import { noRunOutsideEntryRule } from "../rules/no-run-outside-entry.ts"
import { tester } from "./RuleTester.ts"

const source = "/repo/packages/memory/src/extension.ts"

const effect = "import { Effect, ManagedRuntime } from \"effect\"\n"

const run = [{ messageId: "run" }]

tester.run("no-run-outside-entry", noRunOutsideEntryRule, {
  valid: [
    {
      filename: source,
      code: `${effect}const runtime = ManagedRuntime.make(layer)\nexport const f = () => runtime.runPromise(program)`
    },
    { filename: "/repo/packages/eld/src/bin.ts", code: `${effect}Effect.runPromise(program)` },
    { filename: "/repo/packages/memory/test/Memory.test.ts", code: `${effect}await Effect.runPromise(program)` },
    { filename: "/repo/scripts/sync.ts", code: `${effect}Effect.runSync(program)` },
    { filename: source, code: "import { Effect } from \"./Effect.ts\"\nexport const f = () => Effect.runPromise(x)" },
    { filename: source, code: `${effect}export const f = Effect.gen(function*() { return 1 })` }
  ],
  invalid: [
    { filename: source, code: `${effect}export const f = () => Effect.runPromise(program)`, errors: run },
    { filename: source, code: `${effect}export const f = Effect.runSyncExit(program)`, errors: run },
    { filename: source, code: `${effect}export const f = promise.then(Effect.runFork)`, errors: run },
    {
      filename: source,
      code: "import * as E from \"effect/Effect\"\nexport const f = () => E.runPromiseWith(context)(program)",
      errors: run
    },
    {
      filename: source,
      code: "import { runPromise } from \"effect/Effect\"\nexport const f = () => runPromise(program)",
      errors: run
    },
    { filename: "/repo/packages/eld/src/Daemon.ts", code: `${effect}Effect.runPromise(program)`, errors: run }
  ]
})
