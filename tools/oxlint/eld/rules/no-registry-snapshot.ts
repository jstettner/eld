import { defineRule } from "@oxlint/plugins"
import { isTestFile } from "../shared/files.ts"
import { assertionOf, importOrigin, isLiteralLike, memberPath } from "../shared/syntax.ts"

import type { ESTree, SourceCode } from "@oxlint/plugins"

const keysFunctions = new Set(["Object.keys", "Object.values", "Record.keys", "Record.values"])

const isImportedMember = (sourceCode: SourceCode, node: ESTree.Node): boolean => {
  const path = memberPath(node)

  if (path === undefined || importOrigin(sourceCode, path.root) === undefined) return false

  return path.names.length === 1 || (path.names.length === 2 && path.names[1] === "literals")
}

const isRegistry = (sourceCode: SourceCode, node: ESTree.Expression): boolean => {
  if (node.type !== "CallExpression") return isImportedMember(sourceCode, node)

  const callee = memberPath(node.callee)
  const [argument] = node.arguments

  return callee !== undefined
    && callee.names.length === 1
    && keysFunctions.has(`${callee.root.name}.${callee.names[0]}`)
    && node.arguments.length === 1
    && argument !== undefined
    && isImportedMember(sourceCode, argument)
}

const isSnapshot = (matcher: string, expected: ReadonlyArray<ESTree.Argument>): boolean => {
  const [value] = expected

  if (expected.length !== 1 || value === undefined) return false

  if (matcher === "toEqual" || matcher === "toStrictEqual") {
    return value.type === "ArrayExpression"
      && value.elements.length > 0
      && value.elements.every((element) => element !== null && isLiteralLike(element))
  }

  if (matcher === "toHaveLength") return value.type === "Literal" && isLiteralLike(value)

  return matcher === "toContain" && isLiteralLike(value)
}

export const noRegistrySnapshotRule = defineRule({
  meta: {
    type: "suggestion",
    docs: {
      description: "Disallow asserting the current members or size of an imported registry."
    },
    messages: {
      snapshot:
        "This asserts what an imported registry currently holds, so it fails on every legitimate addition. Test a property derived from the source instead (for example, a schema's literals are exactly the record's keys), with fixtures the test builds itself."
    }
  },
  createOnce(context) {
    return {
      before: () => isTestFile(context.filename),
      CallExpression(node) {
        const assertion = assertionOf(node)

        if (assertion === undefined || !isSnapshot(assertion.matcher, assertion.expected)) return

        if (isRegistry(context.sourceCode, assertion.subject)) context.report({ node, messageId: "snapshot" })
      }
    }
  }
})
