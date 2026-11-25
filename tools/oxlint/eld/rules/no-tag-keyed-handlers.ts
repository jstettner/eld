import { defineRule, type ESTree } from "@oxlint/plugins"
import { isPackageSource } from "../shared/files.ts"

const isTagUnion = (node: ESTree.TSType): boolean => {
  if (node.type === "TSIndexedAccessType") {
    const index = node.indexType

    return index.type === "TSLiteralType" && index.literal.type === "Literal" && index.literal.value === "_tag"
  }

  if (node.type === "TSIntersectionType" || node.type === "TSUnionType") return node.types.some(isTagUnion)

  if (node.type === "TSTypeReference") {
    const name = node.typeName
    const first = node.typeArguments?.params[0]

    return name.type === "TSQualifiedName" && name.right.name === "Tags" && first?.type === "TSLiteralType"
      && first.literal.type === "Literal" && first.literal.value === "_tag"
  }

  return false
}

const isFunctionType = (node: ESTree.TSType): boolean =>
  node.type === "TSFunctionType" || (node.type === "TSUnionType" && node.types.some(isFunctionType))

export const noTagKeyedHandlersRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow mapped types from `_tag`s to handlers in package source; use `Match.valueTags`."
    },
    messages: {
      tagKeyedHandlers:
        "This maps each `_tag` to a handler of its variant, which takes a cast to call. Handle the variants with `Match.valueTags` or `Match.tagsExhaustive`, which are exhaustive and type each case, returning everything a variant needs from its one case."
    }
  },
  createOnce(context) {
    return {
      before: () => isPackageSource(context.filename),
      TSMappedType(node) {
        if (
          node.constraint !== null && isTagUnion(node.constraint) && node.typeAnnotation !== null
          && isFunctionType(node.typeAnnotation)
        ) {
          context.report({ node, messageId: "tagKeyedHandlers" })
        }
      }
    }
  }
})
