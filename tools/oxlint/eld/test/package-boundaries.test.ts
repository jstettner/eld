import { packageBoundariesRule } from "../rules/package-boundaries.ts"
import { tester } from "./RuleTester.ts"

const extFile = "/repo/packages/apple-reminders/src/Client.ts"

const extTest = "/repo/packages/apple-reminders/test/Client.test.ts"

const coreFile = "/repo/packages/eld/src/Daemon.ts"

const sdkFile = "/repo/packages/sdk/src/Extension.ts"

const evalFile = "/repo/eval/proactive/ProactiveEval.ts"

tester.run("package-boundaries", packageBoundariesRule, {
  valid: [
    { filename: extFile, code: "import { Effect } from \"effect\"" },
    { filename: extFile, code: "import { Extension } from \"@eld/sdk\"" },
    { filename: extFile, code: "import { File } from \"eld/Paths\"" },
    { filename: extFile, code: "import * as Wire from \"./Wire.ts\"" },
    { filename: extTest, code: "import * as Client from \"../src/Client.ts\"" },
    { filename: extTest, code: "import * as Reminders from \"@eld/apple-reminders/eld\"" },
    { filename: coreFile, code: "import * as Time from \"@eld/sdk/Time\"" },
    { filename: coreFile, code: "import * as Home from \"./Home.ts\"" },
    { filename: sdkFile, code: "import { Schema } from \"effect\"" },
    { filename: sdkFile, code: "import * as Time from \"./Time.ts\"" },
    {
      filename: evalFile,
      code: "import * as Note from \"@eld/ontology/Note\"\nimport * as Wire from \"@eld/apple-reminders/eld\""
    }
  ],
  invalid: [
    {
      filename: extFile,
      code: "import * as Note from \"@eld/ontology/Note\"",
      errors: [{ messageId: "crossExtension" }]
    },
    {
      filename: extFile,
      code: "export { Note } from \"@eld/ontology\"",
      errors: [{ messageId: "crossExtension" }]
    },
    {
      filename: extFile,
      code: "export * from \"@eld/google\"",
      errors: [{ messageId: "crossExtension" }]
    },
    {
      filename: extFile,
      code: "export const load = () => import(\"@eld/ontology\")",
      errors: [{ messageId: "crossExtension" }]
    },
    {
      filename: extTest,
      code: "import * as Note from \"@eld/ontology/Note\"",
      errors: [{ messageId: "crossExtension" }]
    },
    {
      filename: extFile,
      code: "import * as Note from \"../../ontology/src/Note.ts\"",
      errors: [{ messageId: "relativeEscape" }]
    },
    {
      filename: coreFile,
      code: "import * as Google from \"@eld/google\"",
      errors: [{ messageId: "coreImportsExtension" }]
    },
    {
      filename: coreFile,
      code: "import * as Watch from \"../../apple-reminders/src/Watch.ts\"",
      errors: [{ messageId: "relativeEscape" }]
    },
    {
      filename: sdkFile,
      code: "import { Home } from \"eld/Home\"",
      errors: [{ messageId: "sdkDependency" }]
    },
    {
      filename: sdkFile,
      code: "import * as Google from \"@eld/google\"",
      errors: [{ messageId: "sdkDependency" }]
    }
  ]
})
