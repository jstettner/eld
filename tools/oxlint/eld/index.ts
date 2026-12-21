import { eslintCompatPlugin } from "@oxlint/plugins"
import { daemonRelayBoundaryRule } from "./rules/daemon-relay-boundary.ts"
import { noConstantInExpectationRule } from "./rules/no-constant-in-expectation.ts"
import { noConstantPinRule } from "./rules/no-constant-pin.ts"
import { noRegistrySnapshotRule } from "./rules/no-registry-snapshot.ts"
import { noRestatedConstantRule } from "./rules/no-restated-constant.ts"
import { noRunOutsideEntryRule } from "./rules/no-run-outside-entry.ts"
import { noStructLambdaRule } from "./rules/no-struct-lambda.ts"
import { noTagKeyedHandlersRule } from "./rules/no-tag-keyed-handlers.ts"
import { noTypesMutableRule } from "./rules/no-types-mutable.ts"
import { noUndefinedInSignaturesRule } from "./rules/no-undefined-in-signatures.ts"
import { noUnknownParametersRule } from "./rules/no-unknown-parameters.ts"
import { noUntypedJsonRule } from "./rules/no-untyped-json.ts"
import { onlyEffectClassesRule } from "./rules/only-effect-classes.ts"
import { packageBoundariesRule } from "./rules/package-boundaries.ts"
import { preferBrandRule } from "./rules/prefer-brand.ts"
import { preferBrandedIdRule } from "./rules/prefer-branded-id.ts"
import { preferHttpClientRetryRule } from "./rules/prefer-http-client-retry.ts"
import { reasonIsTaggedUnionRule } from "./rules/reason-is-tagged-union.ts"
import { requireWireContractReasonRule } from "./rules/require-wire-contract-reason.ts"

export default eslintCompatPlugin({
  meta: { name: "eld" },
  rules: {
    "daemon-relay-boundary": daemonRelayBoundaryRule,
    "no-constant-in-expectation": noConstantInExpectationRule,
    "no-constant-pin": noConstantPinRule,
    "no-registry-snapshot": noRegistrySnapshotRule,
    "no-restated-constant": noRestatedConstantRule,
    "no-run-outside-entry": noRunOutsideEntryRule,
    "no-struct-lambda": noStructLambdaRule,
    "no-tag-keyed-handlers": noTagKeyedHandlersRule,
    "no-types-mutable": noTypesMutableRule,
    "no-undefined-in-signatures": noUndefinedInSignaturesRule,
    "no-unknown-parameters": noUnknownParametersRule,
    "no-untyped-json": noUntypedJsonRule,
    "only-effect-classes": onlyEffectClassesRule,
    "package-boundaries": packageBoundariesRule,
    "prefer-brand": preferBrandRule,
    "prefer-branded-id": preferBrandedIdRule,
    "prefer-http-client-retry": preferHttpClientRetryRule,
    "reason-is-tagged-union": reasonIsTaggedUnionRule,
    "require-wire-contract-reason": requireWireContractReasonRule
  }
})
