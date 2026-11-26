import type { ESTree, SourceCode } from "@oxlint/plugins"
import { isEffectModule, memberPath } from "./syntax.ts"

const PRIMITIVES = new Set(["String", "NonEmptyString", "Trimmed", "Number", "Finite", "Int", "Boolean", "BigInt"])

const WRAPPERS = new Set([
  "optional",
  "optionalKey",
  "NullOr",
  "UndefinedOr",
  "NullishOr",
  "Array",
  "NonEmptyArray",
  "mutable"
])

const REFINEMENTS = new Set(["check", "annotate"])

export const schemaMember = (sourceCode: SourceCode, node: ESTree.Node): string | undefined => {
  const path = memberPath(node)

  return path !== undefined && path.names.length === 1 && isEffectModule(sourceCode, path.root, "Schema")
    ? path.names[0]
    : undefined
}

const isBrand = (sourceCode: SourceCode, node: ESTree.Node): boolean =>
  node.type === "CallExpression" && schemaMember(sourceCode, node.callee) === "brand"

const propertyOf = (node: ESTree.Node): string | undefined =>
  node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier"
    ? node.property.name
    : undefined

export const unbranded = (sourceCode: SourceCode, node: ESTree.Node): boolean => {
  if (node.type === "MemberExpression") return PRIMITIVES.has(schemaMember(sourceCode, node) ?? "")

  if (node.type !== "CallExpression") return false

  const method = propertyOf(node.callee)

  if (method === "pipe" && node.callee.type === "MemberExpression") {
    return !node.arguments.some((argument) => isBrand(sourceCode, argument))
      && unbranded(sourceCode, node.callee.object)
  }

  if (method !== undefined && REFINEMENTS.has(method) && node.callee.type === "MemberExpression") {
    return unbranded(sourceCode, node.callee.object)
  }

  const constructor = schemaMember(sourceCode, node.callee)
  const [first, second] = node.arguments

  if (constructor !== undefined && WRAPPERS.has(constructor)) {
    return first !== undefined && first.type !== "SpreadElement" && unbranded(sourceCode, first)
  }

  if (constructor === "Record") {
    return [first, second].some((each) =>
      each !== undefined && each.type !== "SpreadElement" && unbranded(sourceCode, each)
    )
  }

  if (constructor === "Union" || constructor === "Tuple") {
    return first?.type === "ArrayExpression"
      && first.elements.some((each) => each !== null && each.type !== "SpreadElement" && unbranded(sourceCode, each))
  }

  return false
}

export const taggedErrorFields = (
  sourceCode: SourceCode,
  node: ESTree.CallExpression
): ESTree.ObjectExpression | undefined => {
  const inner = node.callee

  if (inner.type !== "CallExpression" || schemaMember(sourceCode, inner.callee) !== "TaggedError") return undefined

  const fields = node.arguments[1]

  return fields?.type === "ObjectExpression" ? fields : undefined
}

export const fieldObjects = (
  sourceCode: SourceCode,
  node: ESTree.CallExpression
): ReadonlyArray<ESTree.ObjectExpression> => {
  const constructor = schemaMember(sourceCode, node.callee)
  const [first, second] = node.arguments

  if (constructor === "Struct" && first?.type === "ObjectExpression") return [first]

  if (constructor === "TaggedStruct" && second?.type === "ObjectExpression") return [second]

  if (constructor === "TaggedUnion" && first?.type === "ObjectExpression") {
    return first.properties.flatMap((property) =>
      property.type === "Property" && property.value.type === "ObjectExpression" ? [property.value] : []
    )
  }

  const tagged = taggedErrorFields(sourceCode, node)

  return tagged === undefined ? [] : [tagged]
}
