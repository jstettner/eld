import { preferBrandRule } from "../rules/prefer-brand.ts"
import { tester } from "./RuleTester.ts"

const source = "/repo/packages/core/src/Chat/Chat.ts"

const schema = "import { Schema } from \"effect\"\n"

const field = [{ messageId: "field" }]

const named = [{ messageId: "named" }]

tester.run("prefer-brand", preferBrandRule, {
  valid: [
    {
      filename: source,
      code:
        `${schema}const Handle = Schema.String.pipe(Schema.brand("Handle"))\nexport const Chat = Schema.Struct({ with: Handle })`
    },
    {
      filename: source,
      code:
        `${schema}export const Port = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9 })).pipe(Schema.brand("Port"))`
    },
    {
      filename: source,
      code:
        `${schema}export const Chat = Schema.Struct({ kind: Schema.Literals(["dm", "group"]), cause: Schema.Defect(), data: Schema.Unknown })`
    },
    {
      filename: source,
      code:
        `${schema}const Count = Schema.Int.pipe(Schema.brand("Count"))\nexport const Chat = Schema.Struct({ seen: Schema.optional(Count), all: Schema.Array(Count) })`
    },
    {
      filename: source,
      code: `${schema}export const Type = Schema.Union([Schema.String, Schema.Finite]).pipe(Schema.brand("Type"))`
    },
    {
      filename: "/repo/packages/core/test/Chat.test.ts",
      code: `${schema}const Row = Schema.Struct({ name: Schema.String })`
    }
  ],
  invalid: [
    { filename: source, code: `${schema}export const Chat = Schema.Struct({ with: Schema.String })`, errors: field },
    {
      filename: source,
      code: `${schema}export const Chat = Schema.Struct({ seen: Schema.optional(Schema.Int) })`,
      errors: field
    },
    {
      filename: source,
      code: `${schema}export const Chat = Schema.Struct({ all: Schema.Array(Schema.NonEmptyString) })`,
      errors: field
    },
    {
      filename: source,
      code: `${schema}export const Chat = Schema.Struct({ env: Schema.Record(Schema.String, Schema.String) })`,
      errors: field
    },
    {
      filename: source,
      code: `${schema}export const Chat = Schema.Struct({ port: Schema.Int.check(Schema.isGreaterThan(0)) })`,
      errors: field
    },
    {
      filename: source,
      code:
        `${schema}export const Chat = Schema.Struct({ flag: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(x)) })`,
      errors: field
    },
    {
      filename: source,
      code: `${schema}export const Event = Schema.TaggedUnion({ Sent: { text: Schema.String } })`,
      errors: field
    },
    {
      filename: source,
      code: `${schema}export class Failed extends Schema.TaggedError<Failed>()("Failed", { exitCode: Schema.Int }) {}`,
      errors: field
    },
    { filename: source, code: `${schema}export const Url = Schema.String.check(Schema.isPattern(/x/))`, errors: named }
  ]
})
