import { defineRule } from "@oxlint/plugins"
import { isPackageSource } from "../shared/files.ts"
import { isEffectTypeReference } from "../shared/syntax.ts"

export const noTypesMutableRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow `Types.Mutable` in package source; build the value as one literal."
    },
    messages: {
      typesMutable:
        "`Types.Mutable` builds a value and then assigns its fields. Build it as one literal instead: assign a value that may be `undefined` directly."
    }
  },
  createOnce(context) {
    return {
      before: () => isPackageSource(context.filename),
      TSTypeReference(node) {
        if (isEffectTypeReference(context.sourceCode, node, "Types", "Mutable")) {
          context.report({ node, messageId: "typesMutable" })
        }
      }
    }
  }
})
