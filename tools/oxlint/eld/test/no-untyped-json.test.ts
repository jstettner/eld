import { noUntypedJsonRule } from "../rules/no-untyped-json.ts"
import { tester } from "./RuleTester.ts"

const source = "/repo/packages/core/src/Config/ConfigFile.ts"

tester.run("no-untyped-json", noUntypedJsonRule, {
  valid: [
    {
      filename: source,
      code:
        "import { Schema } from \"effect\"\nconst Name = Schema.String.pipe(Schema.brand(\"Name\"))\nexport const codec = Schema.fromJsonString(Schema.Struct({ name: Name }))"
    },
    {
      filename: source,
      code: "import { Schema } from \"effect\"\nexport const payload = Schema.optional(Schema.Json)"
    },
    {
      filename: source,
      code: "import * as JSON from \"./Json.ts\"\nexport const read = (text: string) => JSON.parse(text)"
    },
    {
      filename: "/repo/packages/sdk/src/Redaction.ts",
      code: "import { Schema } from \"effect\"\nexport const codec = Schema.fromJsonString(Schema.Json)"
    },
    {
      filename: "/repo/packages/sdk/src/Secrets/Secrets.ts",
      code: "import { Schema } from \"effect\"\nexport const codec = Schema.fromJsonString(Schema.Json)"
    },
    {
      filename: "/repo/packages/core/test/Config/ConfigFile.test.ts",
      code: "import { Schema } from \"effect\"\nexport const codec = Schema.fromJsonString(Schema.Json)"
    },
    {
      filename: "/repo/packages/core/test/Config/ConfigFile.test.ts",
      code: "export const read = (text: string) => JSON.parse(text)"
    }
  ],
  invalid: [
    {
      filename: source,
      code: "export const read = (text: string) => JSON.parse(text)",
      errors: [{ messageId: "jsonParse" }]
    },
    {
      filename: source,
      code: "import { Schema } from \"effect\"\nexport const codec = Schema.fromJsonString(Schema.Json)",
      errors: [{ messageId: "untypedCodec" }]
    },
    {
      filename: source,
      code: "import { Schema } from \"effect\"\nexport const codec = Schema.fromJsonString(Schema.Unknown)",
      errors: [{ messageId: "untypedCodec" }]
    },
    {
      filename: source,
      code: "import * as S from \"effect/Schema\"\nexport const codec = S.fromJsonString(S.Any, { space: 2 })",
      errors: [{ messageId: "untypedCodec" }]
    },
    {
      filename: source,
      code: "import { Schema } from \"effect\"\nexport const codec = Schema.UnknownFromJsonString",
      errors: [{ messageId: "untypedCodec" }]
    }
  ]
})
