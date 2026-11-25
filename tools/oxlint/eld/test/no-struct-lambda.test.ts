import { noStructLambdaRule } from "../rules/no-struct-lambda.ts"
import { tester } from "./RuleTester.ts"

const source = "/repo/packages/core/src/Upstream/Upstream.ts"

tester.run("no-struct-lambda", noStructLambdaRule, {
  valid: [
    { filename: source, code: "import { Struct } from \"effect\"\nexport const picked = Struct.pick(value, [\"a\"])" },
    { filename: source, code: "import { Struct } from \"./Struct.ts\"\nexport const f = Struct.lambda(g)" },
    {
      filename: "/repo/packages/core/test/Upstream.test.ts",
      code: "import { Struct } from \"effect\"\nexport const f = Struct.lambda(g)"
    }
  ],
  invalid: [
    {
      filename: source,
      code: "import { Struct } from \"effect\"\nexport const f = Struct.lambda<F>((x) => x)",
      errors: [{ messageId: "structLambda" }]
    },
    {
      filename: source,
      code: "import * as S from \"effect/Struct\"\nexport const f = S.lambda((x) => x)",
      errors: [{ messageId: "structLambda" }]
    },
    {
      filename: source,
      code: "import type { Struct } from \"effect\"\nexport interface F extends Struct.Lambda { readonly out: string }",
      errors: [{ messageId: "structLambda" }]
    },
    {
      filename: source,
      code: "import type { Struct } from \"effect\"\ntype A = Struct.Apply<Struct.Lambda, string>",
      errors: [{ messageId: "structLambda" }]
    }
  ]
})
