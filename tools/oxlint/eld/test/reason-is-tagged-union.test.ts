import { reasonIsTaggedUnionRule } from "../rules/reason-is-tagged-union.ts"
import { tester } from "./RuleTester.ts"

const source = "/repo/packages/core/src/Chat/Chat.ts"

const schema = "import { Schema } from \"effect\"\n"

const reason = [{ messageId: "reason" }]

tester.run("reason-is-tagged-union", reasonIsTaggedUnionRule, {
  valid: [
    {
      filename: source,
      code:
        `${schema}export class E extends Schema.TaggedError<E>()("E", { reason: Schema.Union([Unreadable, Invalid]) }) {}`
    },
    {
      filename: source,
      code: `${schema}export class E extends Schema.TaggedError<E>()("E", { reason: Unreadable }) {}`
    },
    { filename: source, code: `${schema}export class E extends Schema.TaggedError<E>()("E", { file: File }) {}` },
    { filename: source, code: `${schema}export const S = Schema.Struct({ reason: Schema.Literals(["a", "b"]) })` }
  ],
  invalid: [
    {
      filename: source,
      code:
        `${schema}export class E extends Schema.TaggedError<E>()("E", { reason: Schema.Literals(["read", "write"]) }) {}`,
      errors: reason
    },
    {
      filename: source,
      code: `${schema}export class E extends Schema.TaggedError<E>()("E", { reason: Schema.String }) {}`,
      errors: reason
    },
    {
      filename: source,
      code:
        `${schema}export class E extends Schema.TaggedError<E>()("E", { reason: Schema.Union([A, Schema.Literal("x")]) }) {}`,
      errors: reason
    }
  ]
})
