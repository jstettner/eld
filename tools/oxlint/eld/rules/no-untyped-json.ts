import { defineRule, type ESTree } from "@oxlint/plugins"
import { isPackageSource } from "../shared/files.ts"
import { schemaMember } from "../shared/schema.ts"
import { importOrigin } from "../shared/syntax.ts"

const UNTYPED_TARGETS = new Set(["Json", "Unknown", "Any"])

const isJsonTransformModule = (filename: string): boolean =>
  /\/packages\/sdk\/src\/(?:Redaction|Secrets\/Secrets)\.ts$/.test(filename.split("\\").join("/"))

const isJsonParse = (node: ESTree.Expression): boolean =>
  node.type === "MemberExpression"
  && !node.computed
  && node.object.type === "Identifier"
  && node.object.name === "JSON"
  && node.property.type === "Identifier"
  && node.property.name === "parse"

export const noUntypedJsonRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow `JSON.parse` and untyped `Schema.fromJsonString(Schema.Json | Schema.Unknown | Schema.Any)` in package source; decode directly into a domain schema."
    },
    messages: {
      jsonParse:
        "Use `Schema.fromJsonString(DomainSchema)` to decode JSON directly into a typed domain schema at the boundary instead of `JSON.parse`.",
      untypedCodec:
        "Decode JSON directly into its domain schema with `Schema.fromJsonString(DomainSchema)` instead of round-tripping through `Schema.Json` or `Schema.Unknown`. For lossless JSON redaction or secret-reference resolution, use `@eld/sdk/Redaction` or `@eld/sdk/Secrets/Secrets`."
    }
  },
  createOnce(context) {
    return {
      before: () => isPackageSource(context.filename) && !isJsonTransformModule(context.filename),
      CallExpression(node) {
        if (
          isJsonParse(node.callee)
          && node.callee.type === "MemberExpression"
          && node.callee.object.type === "Identifier"
          && importOrigin(context.sourceCode, node.callee.object) === undefined
        ) {
          context.report({ node, messageId: "jsonParse" })

          return
        }

        if (schemaMember(context.sourceCode, node.callee) !== "fromJsonString") return

        const [target] = node.arguments

        if (target === undefined || target.type === "SpreadElement") return

        const member = schemaMember(context.sourceCode, target)

        if (member !== undefined && UNTYPED_TARGETS.has(member)) {
          context.report({ node, messageId: "untypedCodec" })
        }
      },
      MemberExpression(node) {
        if (schemaMember(context.sourceCode, node) === "UnknownFromJsonString") {
          context.report({ node, messageId: "untypedCodec" })
        }
      }
    }
  }
})
