import { preferBrandedIdRule } from "../rules/prefer-branded-id.ts"
import { tester } from "./RuleTester.ts"

const source = "/repo/packages/core/src/Model/Model.ts"

const schema = "import { Schema } from \"effect\"\n"

const plainStringId = (name: string) => [{ messageId: "plainStringId", data: { name } }]

tester.run("prefer-branded-id", preferBrandedIdRule, {
  valid: [
    {
      filename: source,
      code: `${schema}import * as Ids from "../Ids.ts"\nexport const M = Schema.Struct({ modelId: Ids.ModelId })`
    },
    {
      filename: source,
      code: `${schema}export const M = Schema.Struct({ modelId: Schema.String.pipe(Schema.brand("ModelId")) })`
    },
    { filename: source, code: `${schema}export const M = Schema.Struct({ tool_call_id: Schema.String })` },
    { filename: source, code: `${schema}export const M = Schema.Struct({ id: Schema.String })` },
    { filename: source, code: "export interface M { readonly name: string }" },
    {
      filename: "/repo/packages/core/test/Model/Model.test.ts",
      code: "export interface M { readonly modelId: string }"
    }
  ],
  invalid: [
    {
      filename: source,
      code: `${schema}export const M = Schema.Struct({ modelId: Schema.String })`,
      errors: plainStringId("modelId")
    },
    {
      filename: source,
      code:
        `${schema}export const M = Schema.Struct({ upstreamModelId: Schema.NonEmptyString.check(Schema.isMaxLength(256)) })`,
      errors: plainStringId("upstreamModelId")
    },
    {
      filename: source,
      code: `${schema}export const M = Schema.TaggedStruct("M", { traceId: Schema.optional(Schema.String) })`,
      errors: plainStringId("traceId")
    },
    {
      filename: source,
      code: "export interface M { readonly orgId: string }",
      errors: plainStringId("orgId")
    },
    {
      filename: source,
      code: "export const f = (workloadId: string) => workloadId",
      errors: plainStringId("workloadId")
    },
    {
      filename: source,
      code: "export type M = { orgId?: string | undefined }",
      errors: plainStringId("orgId")
    }
  ]
})
