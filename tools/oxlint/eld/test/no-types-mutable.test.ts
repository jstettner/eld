import { noTypesMutableRule } from "../rules/no-types-mutable.ts"
import { tester } from "./RuleTester.ts"

const source = "/repo/packages/core/src/Trace/TraceRecording.ts"

tester.run("no-types-mutable", noTypesMutableRule, {
  valid: [
    {
      filename: source,
      code: "import { Wire } from \"@eld/core\"\nexport const call = Wire.compact<ModelCall>({ model, usage })"
    },
    {
      filename: source,
      code: "import type { Types } from \"./Types.ts\"\nconst call: Types.Mutable<ModelCall> = { model }"
    },
    {
      filename: "/repo/packages/core/test/Trace/TraceRecording.test.ts",
      code: "import type { Types } from \"effect\"\nconst call: Types.Mutable<ModelCall> = { model }"
    }
  ],
  invalid: [
    {
      filename: source,
      code: "import type { Types } from \"effect\"\nconst call: Types.Mutable<ModelCall> = { model }",
      errors: [{ messageId: "typesMutable" }]
    },
    {
      filename: source,
      code: "import type * as T from \"effect/Types\"\nconst call: T.Mutable<ModelCall> = { model }",
      errors: [{ messageId: "typesMutable" }]
    }
  ]
})
