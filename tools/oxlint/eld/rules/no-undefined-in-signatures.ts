import { defineRule, type ESTree } from "@oxlint/plugins"
import { isPackageSource } from "../shared/files.ts"

type Signature =
  | ESTree.ArrowFunctionExpression
  | ESTree.Function
  | ESTree.TSFunctionType
  | ESTree.TSMethodSignature
  | ESTree.TSCallSignatureDeclaration

const holdsUndefined = (type: ESTree.TSType | null | undefined): boolean =>
  type !== null && type !== undefined && (
    type.type === "TSUndefinedKeyword"
    || (type.type === "TSUnionType" && type.types.some((member) => member.type === "TSUndefinedKeyword"))
  )

export const noUndefinedInSignaturesRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow optional parameters and `undefined` in function signatures; use `Option`."
    },
    messages: {
      optional:
        "`{{name}}` is an optional parameter. Inside functions an absent value is an `Option`: take `Option.Option<T>`, and let callers pass `Option.none()`.",
      parameter:
        "`{{name}}` may be `undefined`. Inside functions an absent value is an `Option`: take `Option.Option<T>` instead.",
      returns: "This function may return `undefined`. Return an `Option`, or a tagged union of its outcomes, instead."
    }
  },
  createOnce(context) {
    const check = (node: Signature) => {
      for (const parameter of node.params) {
        const target = parameter.type === "TSParameterProperty" ? parameter.parameter : parameter

        if (target.type !== "Identifier") continue

        const name = target.name
        const optional: boolean = target.optional ?? false

        if (optional) context.report({ node: target, messageId: "optional", data: { name } })

        if (!optional && holdsUndefined(target.typeAnnotation?.typeAnnotation)) {
          context.report({ node: target, messageId: "parameter", data: { name } })
        }
      }

      if (holdsUndefined(node.returnType?.typeAnnotation)) context.report({ node, messageId: "returns" })
    }

    return {
      before: () => isPackageSource(context.filename),
      ArrowFunctionExpression: check,
      FunctionDeclaration: check,
      FunctionExpression(node) {
        if (node.parent.type === "MethodDefinition" && node.parent.override) return

        check(node)
      },
      TSFunctionType: check,
      TSMethodSignature: check,
      TSCallSignatureDeclaration: check
    }
  }
})
