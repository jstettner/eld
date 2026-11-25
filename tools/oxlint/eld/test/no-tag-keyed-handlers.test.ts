import { noTagKeyedHandlersRule } from "../rules/no-tag-keyed-handlers.ts"
import { tester } from "./RuleTester.ts"

const source = "/repo/packages/cli/src/Remedies.ts"

tester.run("no-tag-keyed-handlers", noTagKeyedHandlersRule, {
  valid: [
    {
      filename: source,
      code: "const strength = { owner: 2, admin: 1 } as const satisfies { readonly [R in Role]: number }"
    },
    {
      filename: source,
      code: "type Labels = { readonly [K in Failure[\"_tag\"]]: string }"
    },
    {
      filename: source,
      code: "type Handlers = { readonly [K in Role]: (role: K) => string }"
    },
    {
      filename: "/repo/packages/cli/test/Remedies.test.ts",
      code: "type ByTag<F> = { [K in F[\"_tag\"]]: (f: Extract<F, { _tag: K }>) => string }"
    }
  ],
  invalid: [
    {
      filename: source,
      code: "type ByTag<F, A> = { readonly [K in F[\"_tag\"]]: (failure: Extract<F, { readonly _tag: K }>) => A }",
      errors: [{ messageId: "tagKeyedHandlers" }]
    },
    {
      filename: source,
      code: "type Partial<F> = { [K in F[\"_tag\"]]?: ((f: F) => string) | undefined }",
      errors: [{ messageId: "tagKeyedHandlers" }]
    },
    {
      filename: source,
      code: "import type { Types } from \"effect\"\ntype H<F> = { [K in Types.Tags<\"_tag\", F>]: (f: F) => string }",
      errors: [{ messageId: "tagKeyedHandlers" }]
    }
  ]
})
