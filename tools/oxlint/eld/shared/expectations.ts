import type { ESTree } from "@oxlint/plugins"

const matchers = new Set([
  "toBe",
  "toEqual",
  "toStrictEqual",
  "toMatchObject",
  "toContain",
  "toContainEqual",
  "toHaveProperty"
])

const modifiers = new Set(["not", "resolves", "rejects"])

type MemberExpression = Extract<ESTree.Node, { readonly type: "MemberExpression" }>

export const propertyName = (node: MemberExpression): string | undefined =>
  !node.computed && node.property.type === "Identifier" ? node.property.name : undefined

export interface Expectation {
  readonly subject: ESTree.Expression
  readonly matcher: string
  readonly expected: ReadonlyArray<ESTree.Argument>
}

const expectationOf = (node: ESTree.CallExpression): Expectation | undefined => {
  const callee = node.callee

  if (callee.type !== "MemberExpression") return undefined

  const matcher = propertyName(callee)

  if (matcher === undefined || !matchers.has(matcher)) return undefined

  let chain: ESTree.Node = callee.object

  while (chain.type === "MemberExpression") {
    const modifier = propertyName(chain)

    if (modifier === undefined || !modifiers.has(modifier)) return undefined

    chain = chain.object
  }

  if (chain.type !== "CallExpression" || chain.callee.type !== "Identifier" || chain.callee.name !== "expect") {
    return undefined
  }

  const subject = chain.arguments[0]

  if (subject === undefined || subject.type === "SpreadElement") return undefined

  return { subject, matcher, expected: node.arguments }
}

export const expectationHolding = (node: ESTree.Node): Expectation | undefined => {
  let child = node
  let parent = node.parent

  while (parent !== null) {
    if (parent.type === "CallExpression" && parent.callee !== child) {
      const expectation = expectationOf(parent)

      if (expectation !== undefined) return expectation
    }

    child = parent
    parent = parent.parent
  }

  return undefined
}
