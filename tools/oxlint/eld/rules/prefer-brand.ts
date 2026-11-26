import { defineRule } from "@oxlint/plugins"
import { isPackageSource } from "../shared/files.ts"
import { fieldObjects, unbranded } from "../shared/schema.ts"

export const preferBrandRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require a brand on every primitive schema a field or a named schema holds."
    },
    messages: {
      field:
        "`{{name}}` holds an unbranded primitive schema, so any other value of the same type could be swapped in. Brand it with what it is (`Schema.String.pipe(Schema.brand(\"…\"))`), or reuse the brand that already names this concept.",
      named:
        "`{{name}}` names a primitive schema without a brand. Add `.pipe(Schema.brand(\"…\"))`, or reuse the brand that already names this concept."
    }
  },
  createOnce(context) {
    return {
      before: () => isPackageSource(context.filename),
      CallExpression(node) {
        for (const fields of fieldObjects(context.sourceCode, node)) {
          for (const property of fields.properties) {
            if (property.type !== "Property" || !unbranded(context.sourceCode, property.value)) continue

            const name = property.key.type === "Identifier"
              ? property.key.name
              : context.sourceCode.getText(property.key)

            context.report({ node: property, messageId: "field", data: { name } })
          }
        }
      },
      VariableDeclarator(node) {
        if (node.id.type !== "Identifier" || node.init === null || !unbranded(context.sourceCode, node.init)) return

        context.report({ node, messageId: "named", data: { name: node.id.name } })
      }
    }
  }
})
