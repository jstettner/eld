import { defineRule, type ESTree, type SourceCode } from "@oxlint/plugins"
import { isPackageSource } from "../shared/files.ts"
import { isEffectModule, memberPath } from "../shared/syntax.ts"

const CAMEL_CASE = /^[a-z][A-Za-z0-9]*$/

const namesKindOfId = (name: string): boolean => CAMEL_CASE.test(name) && name.endsWith("Id")

const stringSchemas = new Set(["String", "NonEmptyString"])

const wrappers = new Set(["optional", "optionalKey", "NullOr", "UndefinedOr"])

const refinements = new Set(["check", "pipe", "annotate"])

const schemaMember = (node: ESTree.Node, sourceCode: SourceCode): string | undefined => {
  const path = memberPath(node)

  return path !== undefined && path.names.length === 1 && isEffectModule(sourceCode, path.root, "Schema")
    ? path.names[0]
    : undefined
}

const isBrand = (node: ESTree.Node): boolean =>
  node.type === "CallExpression"
  && node.callee.type === "MemberExpression"
  && !node.callee.computed
  && node.callee.property.type === "Identifier"
  && node.callee.property.name === "brand"

const isPlainStringSchema = (node: ESTree.Node, sourceCode: SourceCode): boolean => {
  const member = schemaMember(node, sourceCode)

  if (member !== undefined) return stringSchemas.has(member)

  if (node.type !== "CallExpression") return false

  const wrapper = schemaMember(node.callee, sourceCode)
  const [first] = node.arguments

  if (wrapper !== undefined) {
    return wrappers.has(wrapper) && first !== undefined && first.type !== "SpreadElement"
      && isPlainStringSchema(first, sourceCode)
  }

  const callee = node.callee

  if (
    callee.type !== "MemberExpression" || callee.computed || callee.property.type !== "Identifier"
    || !refinements.has(callee.property.name) || node.arguments.some(isBrand)
  ) {
    return false
  }

  return isPlainStringSchema(callee.object, sourceCode)
}

const isPlainStringType = (node: ESTree.TSType): boolean => {
  if (node.type === "TSStringKeyword") return true

  if (node.type !== "TSUnionType") return false

  return node.types.some((type) => type.type === "TSStringKeyword")
    && node.types.every((type) =>
      type.type === "TSStringKeyword" || type.type === "TSUndefinedKeyword" || type.type === "TSNullKeyword"
    )
}

const keyName = (key: ESTree.Node): string | undefined => {
  if (key.type === "Identifier") return key.name

  return key.type === "Literal" ? String(key.value) : undefined
}

const isStructFields = (node: ESTree.Node, sourceCode: SourceCode): boolean => {
  const call = node.parent

  if (call?.type !== "CallExpression") return false

  const member = schemaMember(call.callee, sourceCode)

  return (member === "Struct" && call.arguments[0] === node) ||
    (member === "TaggedStruct" && call.arguments[1] === node)
}

export const preferBrandedIdRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow camelCase `…Id` names typed as a plain string; use a branded id from `Ids`."
    },
    messages: {
      plainStringId:
        "{{name}} is an identifier typed as a plain string. Use its branded schema from `Ids` (e.g. `Ids.ModelId`), or add one there, so ids of different kinds can't be mixed up. Mirrors of external wire formats keep their plain strings and use snake_case keys, which this rule skips."
    }
  },
  createOnce(context) {
    return {
      before: () => isPackageSource(context.filename),
      Property(node) {
        if (node.computed || node.parent?.type !== "ObjectExpression") return

        const name = keyName(node.key)

        if (
          name !== undefined && namesKindOfId(name) && isStructFields(node.parent, context.sourceCode)
          && isPlainStringSchema(node.value, context.sourceCode)
        ) {
          context.report({ node, messageId: "plainStringId", data: { name } })
        }
      },
      TSPropertySignature(node) {
        const name = node.computed ? undefined : keyName(node.key)

        if (
          name !== undefined && namesKindOfId(name) && node.typeAnnotation !== null
          && node.typeAnnotation !== undefined && isPlainStringType(node.typeAnnotation.typeAnnotation)
        ) {
          context.report({ node, messageId: "plainStringId", data: { name } })
        }
      },
      Identifier(node) {
        const annotation = "typeAnnotation" in node ? node.typeAnnotation : undefined

        if (
          namesKindOfId(node.name) && annotation !== null && annotation !== undefined
          && isPlainStringType(annotation.typeAnnotation)
        ) {
          context.report({ node, messageId: "plainStringId", data: { name: node.name } })
        }
      }
    }
  }
})
