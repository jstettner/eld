import type { ESTree, Scope, SourceCode, Variable } from "@oxlint/plugins"

export type Identifier = Extract<ESTree.Node, { readonly type: "Identifier" }>

export const literalKey = (node: ESTree.Node): string | undefined => {
  if (node.type === "TemplateLiteral") {
    const cooked = node.expressions.length === 0 ? node.quasis[0]?.value.cooked : undefined

    return cooked === undefined || cooked === null ? undefined : JSON.stringify(cooked)
  }

  if (node.type !== "Literal" || "regex" in node || "bigint" in node) return undefined

  if (node.value === null || node.value === true || node.value === false) return undefined

  return JSON.stringify(node.value)
}

export const isLiteralLike = (node: ESTree.Node): boolean => {
  if (node.type === "Literal") return !("regex" in node)

  if (node.type === "TemplateLiteral") return node.expressions.length === 0

  if (node.type === "UnaryExpression") return node.operator === "-" && isLiteralLike(node.argument)

  if (node.type === "BinaryExpression") return isLiteralLike(node.left) && isLiteralLike(node.right)

  return false
}

export interface Assertion {
  readonly subject: ESTree.Expression
  readonly matcher: string
  readonly expected: ReadonlyArray<ESTree.Argument>
}

export const assertionOf = (node: ESTree.CallExpression): Assertion | undefined => {
  const callee = node.callee

  if (callee.type !== "MemberExpression" || callee.computed || callee.property.type !== "Identifier") return undefined

  const call = callee.object

  if (call.type !== "CallExpression" || call.callee.type !== "Identifier" || call.callee.name !== "expect") {
    return undefined
  }

  const subject = call.arguments[0]

  if (subject === undefined || subject.type === "SpreadElement") return undefined

  return { subject, matcher: callee.property.name, expected: node.arguments }
}

export interface MemberPath {
  readonly root: Identifier
  readonly names: ReadonlyArray<string>
}

export const memberPath = (node: ESTree.Node): MemberPath | undefined => {
  if (node.type === "Identifier") return { root: node, names: [] }

  if (node.type !== "MemberExpression" || node.computed || node.property.type !== "Identifier") return undefined

  const object = memberPath(node.object)

  return object === undefined ? undefined : { root: object.root, names: [...object.names, node.property.name] }
}

export const resolve = (sourceCode: SourceCode, identifier: Identifier): Variable | undefined => {
  let scope: Scope | null = sourceCode.getScope(identifier)

  while (scope !== null) {
    const variable = scope.set.get(identifier.name)

    if (variable !== undefined) return variable

    scope = scope.upper
  }

  return undefined
}

export interface ImportOrigin {
  readonly source: string
  readonly imported: string
}

export const importOrigin = (
  sourceCode: SourceCode,
  identifier: Identifier
): ImportOrigin | undefined => {
  const definition = resolve(sourceCode, identifier)?.defs.find((def) => def.type === "ImportBinding")

  if (definition === undefined || definition.parent?.type !== "ImportDeclaration") return undefined

  const source = definition.parent.source.value
  const specifier = definition.node

  if (specifier.type === "ImportNamespaceSpecifier") return { source, imported: "*" }

  if (specifier.type === "ImportDefaultSpecifier") return { source, imported: "default" }

  if (specifier.type === "ImportSpecifier") {
    return {
      source,
      imported: specifier.imported.type === "Identifier" ? specifier.imported.name : specifier.imported.value
    }
  }

  return undefined
}

export const isEffectModule = (
  sourceCode: SourceCode,
  identifier: Identifier,
  name: string
): boolean => {
  const origin = importOrigin(sourceCode, identifier)

  if (origin === undefined) return identifier.name === name

  return (origin.source === "effect" && origin.imported === name)
    || (origin.source === `effect/${name}` && origin.imported === "*")
}

export const isEffectTypeReference = (
  sourceCode: SourceCode,
  node: ESTree.TSTypeReference,
  module: string,
  name: string
): boolean => {
  const typeName = node.typeName

  return typeName.type === "TSQualifiedName"
    && typeName.right.name === name
    && typeName.left.type === "Identifier"
    && isEffectModule(sourceCode, typeName.left, module)
}
