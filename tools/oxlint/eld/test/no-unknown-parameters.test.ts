import { noUnknownParametersRule } from "../rules/no-unknown-parameters.ts"
import { tester } from "./RuleTester.ts"

const filename = "/repo/packages/core/src/Scoring/Run.ts"

tester.run("no-unknown-parameters", noUnknownParametersRule, {
  valid: [
    { filename, code: "const f = (cause: unknown) => String(cause)" },
    { filename, code: "const isText = (value: unknown): value is string => typeof value === \"string\"" },
    {
      filename,
      code: "const consume = (body: unknown, delivery: Delivery) =>\n" +
        "  Schema.decodeUnknownEffect(Trial)(body).pipe(Effect.flatMap((trial) => score(trial, delivery)))"
    },
    {
      filename,
      code: "const decodeConfig = Schema.decodeUnknownResult(EnvConfig)\n" +
        "export const decode = (file: unknown) => decodeConfig(file).pipe(Result.mapError(invalid))"
    },
    { filename, code: "function parse(input: unknown) { return decodeUnknownSync(Row)(input) }" }
  ],
  invalid: [
    { filename, code: "const f = (input: unknown) => input", errors: [{ messageId: "unknownParameter" }] },
    {
      filename,
      code: "const f = (body: unknown) => { log(body); return Schema.decodeUnknownSync(Trial)(body) }",
      errors: [{ messageId: "unknownParameter" }]
    },
    {
      filename,
      code: "const f = (body: unknown) => Schema.decodeSync(Trial)(body)",
      errors: [{ messageId: "unknownParameter" }]
    },
    {
      filename,
      code: "const decodeConfig = Schema.decodeUnknownResult(EnvConfig)\n" +
        "const f = (file: unknown) => other(file)",
      errors: [{ messageId: "unknownParameter" }]
    }
  ]
})
