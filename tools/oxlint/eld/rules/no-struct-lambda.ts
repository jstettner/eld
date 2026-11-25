import { defineRule } from "@oxlint/plugins"
import { isPackageSource } from "../shared/files.ts"
import { isEffectModule, isEffectTypeReference, memberPath } from "../shared/syntax.ts"

export const noStructLambdaRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow `Struct.lambda` and `Struct.Lambda`; give the record's values one type."
    },
    messages: {
      structLambda:
        "`Struct.lambda` maps a record of differently typed values at the type level. Give the record's values one type instead, for example by having each entry build the same interface from its own configuration."
    }
  },
  createOnce(context) {
    return {
      before: () => isPackageSource(context.filename),
      CallExpression(node) {
        const callee = memberPath(node.callee)

        if (
          callee !== undefined
          && callee.names.length === 1
          && callee.names[0] === "lambda"
          && isEffectModule(context.sourceCode, callee.root, "Struct")
        ) {
          context.report({ node, messageId: "structLambda" })
        }
      },
      TSInterfaceHeritage(node) {
        const heritage = memberPath(node.expression)

        if (
          heritage !== undefined
          && heritage.names.length === 1
          && heritage.names[0] === "Lambda"
          && isEffectModule(context.sourceCode, heritage.root, "Struct")
        ) {
          context.report({ node, messageId: "structLambda" })
        }
      },
      TSTypeReference(node) {
        if (isEffectTypeReference(context.sourceCode, node, "Struct", "Lambda")) {
          context.report({ node, messageId: "structLambda" })
        }
      }
    }
  }
})
