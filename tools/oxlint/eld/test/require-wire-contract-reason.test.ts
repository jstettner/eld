import { requireWireContractReasonRule } from "../rules/require-wire-contract-reason.ts"
import { tester } from "./RuleTester.ts"

const filename = "/repo/packages/core/test/Route/Route.test.ts"

const missing = (rule: string) => ({ messageId: "missingReason", data: { rule } })

tester.run("require-wire-contract-reason", requireWireContractReasonRule, {
  valid: [
    {
      filename,
      code: "// oxlint-disable-next-line eld/no-restated-constant -- wire contract: clients read this header\nx()"
    },
    { filename, code: "x() // oxlint-disable-line eld/no-constant-pin -- wire contract: clients send it" },
    { filename, code: "/* oxlint-disable eld/no-constant-in-expectation -- wire contract: clients read these */" },
    { filename, code: "// oxlint-disable-next-line no-console\nconsole.log(1)" },
    { filename, code: "/* oxlint-enable eld/no-restated-constant */" },
    { filename, code: "// a comment that mentions eld/no-restated-constant" }
  ],
  invalid: [
    {
      filename,
      code: "// oxlint-disable-next-line eld/no-restated-constant\nx()",
      errors: [missing("eld/no-restated-constant")]
    },
    {
      filename,
      code: "// oxlint-disable-next-line eld/no-restated-constant -- the value is fine\nx()",
      errors: [missing("eld/no-restated-constant")]
    },
    {
      filename,
      code: "// oxlint-disable-next-line eld/no-restated-constant -- wire contract:\nx()",
      errors: [missing("eld/no-restated-constant")]
    },
    {
      filename,
      code: "x() // eslint-disable-line no-console, eld/no-constant-pin",
      errors: [missing("eld/no-constant-pin")]
    },
    {
      filename,
      code: "/* oxlint-disable eld/no-constant-in-expectation, eld/no-restated-constant -- legacy */",
      errors: [missing("eld/no-constant-in-expectation"), missing("eld/no-restated-constant")]
    }
  ]
})
