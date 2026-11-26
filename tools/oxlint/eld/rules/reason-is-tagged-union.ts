import { defineRule, type ESTree, type SourceCode } from "@oxlint/plugins"
import { isPackageSource } from "../shared/files.ts"
import { schemaMember, taggedErrorFields } from "../shared/schema.ts"

const isTaggedReason = (sourceCode: SourceCode, node: ESTree.Node): boolean => {
  if (node.type === "Identifier") return true

  if (node.type !== "CallExpression" || schemaMember(sourceCode, node.callee) !== "Union") return false

  const [members] = node.arguments

  return members?.type === "ArrayExpression"
    && members.elements.every((member) => member !== null && member.type === "Identifier")
}

export const reasonIsTaggedUnionRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require an error's `reason` to be a tagged error or a `Schema.Union` of them."
    },
    messages: {
      reason:
        "An error's `reason` is a tagged error, or a `Schema.Union` of tagged errors, one per cause, so callers can `Effect.catchReason` it (reference/effect/ai-docs/src/01_effect/04_errors/20_reason-errors.ts). Make each cause a `Schema.TaggedError` with its own fields and `message` getter."
    }
  },
  createOnce(context) {
    return {
      before: () => isPackageSource(context.filename),
      CallExpression(node) {
        const fields = taggedErrorFields(context.sourceCode, node)

        if (fields === undefined) return

        for (const property of fields.properties) {
          if (
            property.type === "Property"
            && property.key.type === "Identifier"
            && property.key.name === "reason"
            && !isTaggedReason(context.sourceCode, property.value)
          ) {
            context.report({ node: property, messageId: "reason" })
          }
        }
      }
    }
  }
})
