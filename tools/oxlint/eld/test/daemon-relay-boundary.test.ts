import { describe, expect, it } from "@effect/vitest"
import { daemonRelayBoundaryRule } from "../rules/daemon-relay-boundary.ts"
import { fixtureRepo, lintRepo } from "./fixtureRepo.ts"
import { tester } from "./RuleTester.ts"

const eldFile = "/repo/packages/apple-reminders/src/eld.ts"

const extFile = "/repo/packages/apple-reminders/src/extension.ts"

tester.run("daemon-relay-boundary", daemonRelayBoundaryRule, {
  valid: [
    {
      filename: eldFile,
      code:
        "import { Extension } from \"eld\"\nimport type * as Relay from \"eld/Relay\"\nexport type Err = Relay.CallError\nexport default Extension.sensor({ name: \"x\", config, run })"
    },
    {
      filename: extFile,
      code:
        "import { Extension } from \"eld\"\nimport * as Relay from \"eld/Relay\"\nexport default function(pi) { const runtime = Extension.runtime(pi, layer); return runtime.runPromise(Relay.call(op, {})) }"
    },
    {
      filename: "/repo/packages/apple-reminders/src/Client.ts",
      code:
        "import { ChildProcess } from \"effect/process\"\nexport const open = () => ChildProcess.make(\"/usr/bin/open\", [])"
    },
    {
      filename: "/repo/packages/apple-reminders/src/bin.ts",
      code: "import * as Relay from \"eld/Relay\"\nimport * as Client from \"./Client.ts\"\nexport { Client, Relay }"
    },
    {
      filename: "/repo/packages/eld/src/Relay.ts",
      code: "import * as Relay from \"eld/Relay\"\nexport const call = Relay.call"
    }
  ],
  invalid: [
    {
      filename: eldFile,
      code: "import * as Relay from \"eld/Relay\"\nexport const run = () => Relay.call(op, {})",
      errors: [{ messageId: "daemonDirectRelay" }]
    },
    {
      filename: "/repo/packages/apple-reminders/src/Handlers.ts",
      code:
        "import { Extension } from \"eld\"\nimport * as Relay from \"eld/Relay\"\nexport const handler = Extension.rpcs(group, Relay.call(group, run))",
      errors: [{ messageId: "daemonDirectRelay" }]
    },
    {
      filename: extFile,
      code:
        "import { Extension } from \"eld\"\nconst OPEN = \"/usr/bin/open\"\nexport default function(pi) { const r = Extension.runtime(pi, layer); return [r, OPEN] }",
      errors: [{ messageId: "extensionDirectSessionLaunch" }]
    },
    {
      filename: extFile,
      code:
        "import { ChildProcess } from \"effect/process\"\nimport { Extension } from \"eld\"\nexport default function(pi) { const r = Extension.runtime(pi, layer); return [r, ChildProcess.make(\"shortcuts\", [\"run\"])] }",
      errors: [{ messageId: "extensionDirectSessionLaunch" }]
    }
  ]
})

const codes = (diagnostics: ReadonlyArray<{ readonly code?: string }>) =>
  diagnostics.flatMap(({ code }) => code === "eld(daemon-relay-boundary)" ? [code] : [])

describe("daemon-relay-boundary across files", () => {
  it("flags transitive Relay imports from daemon modules and transitive macOS session launches from pi extensions", () => {
    const root = fixtureRepo({
      "packages/sample/src/Client.ts": `import { ChildProcess } from "effect/process"
export const run = () => ChildProcess.make("/usr/bin/open", [])
`,
      "packages/sample/src/Relayed.ts": `import * as Relay from "eld/Relay"
export const call = Relay.call
`,
      "packages/sample/src/Watch.ts": `import * as Relayed from "./Relayed.ts"
export const poll = Relayed.call
`,
      "packages/sample/src/eld.ts": `import { Extension } from "eld"
import * as Watch from "./Watch.ts"
export default Extension.sensor({ name: "sample", config, run: Watch.poll })
`,
      "packages/sample/src/Tools.ts": `import * as Client from "./Client.ts"
export const list = Client.run
`,
      "packages/sample/src/extension.ts": `import { Extension } from "eld"
import * as Tools from "./Tools.ts"
export default function(pi) {
  const runtime = Extension.runtime(pi, layer)
  return [runtime, Tools.list]
}
`
    })

    const diagnostics = lintRepo(root)

    expect(codes(diagnostics.get("packages/sample/src/eld.ts") ?? [])).toEqual(["eld(daemon-relay-boundary)"])
    expect(codes(diagnostics.get("packages/sample/src/extension.ts") ?? [])).toEqual(["eld(daemon-relay-boundary)"])
  })

  it("allows type-only Relay imports in shared operations modules and clean split between direct and relayed layers", () => {
    const root = fixtureRepo({
      "packages/sample/src/Operations.ts": `import type * as Relay from "eld/Relay"
export type OpError = Relay.CallError
export const op = () => 1
`,
      "packages/sample/src/Client.ts": `import { ChildProcess } from "effect/process"
export const run = () => ChildProcess.make("/usr/bin/open", [])
`,
      "packages/sample/src/Direct.ts": `import * as Client from "./Client.ts"
import * as Operations from "./Operations.ts"
export const run = () => [Client.run, Operations.op]
`,
      "packages/sample/src/Relayed.ts": `import * as Relay from "eld/Relay"
import * as Operations from "./Operations.ts"
export const layer = () => [Relay.call, Operations.op]
`,
      "packages/sample/src/eld.ts": `import { Extension } from "eld"
import * as Direct from "./Direct.ts"
export default Extension.sensor({ name: "sample", config, run: Direct.run })
`,
      "packages/sample/src/extension.ts": `import { Extension } from "eld"
import * as Relayed from "./Relayed.ts"
export default function(pi) {
  const runtime = Extension.runtime(pi, Relayed.layer)
  return runtime
}
`
    })

    const diagnostics = lintRepo(root)

    expect(codes(diagnostics.get("packages/sample/src/eld.ts") ?? [])).toEqual([])
    expect(codes(diagnostics.get("packages/sample/src/extension.ts") ?? [])).toEqual([])
  })
})
