import { eslintCompatPlugin } from "@oxlint/plugins"
import { noConstantInExpectationRule } from "./rules/no-constant-in-expectation.ts"
import { noConstantPinRule } from "./rules/no-constant-pin.ts"
import { noProvideRequestRule } from "./rules/no-provide-request.ts"
import { noRegistrySnapshotRule } from "./rules/no-registry-snapshot.ts"
import { noRestatedConstantRule } from "./rules/no-restated-constant.ts"
import { noStructLambdaRule } from "./rules/no-struct-lambda.ts"
import { noTagKeyedHandlersRule } from "./rules/no-tag-keyed-handlers.ts"
import { noTypesMutableRule } from "./rules/no-types-mutable.ts"
import { noUnknownParametersRule } from "./rules/no-unknown-parameters.ts"
import { preferBrandedIdRule } from "./rules/prefer-branded-id.ts"
import { preferHttpClientRetryRule } from "./rules/prefer-http-client-retry.ts"
import { preferSqlSchemaRule } from "./rules/prefer-sql-schema.ts"
import { requireWireContractReasonRule } from "./rules/require-wire-contract-reason.ts"

export default eslintCompatPlugin({
  meta: { name: "eld" },
  rules: {
    "no-constant-in-expectation": noConstantInExpectationRule,
    "no-constant-pin": noConstantPinRule,
    "no-provide-request": noProvideRequestRule,
    "no-registry-snapshot": noRegistrySnapshotRule,
    "no-restated-constant": noRestatedConstantRule,
    "no-struct-lambda": noStructLambdaRule,
    "no-tag-keyed-handlers": noTagKeyedHandlersRule,
    "no-types-mutable": noTypesMutableRule,
    "no-unknown-parameters": noUnknownParametersRule,
    "prefer-branded-id": preferBrandedIdRule,
    "prefer-http-client-retry": preferHttpClientRetryRule,
    "prefer-sql-schema": preferSqlSchemaRule,
    "require-wire-contract-reason": requireWireContractReasonRule
  }
})
