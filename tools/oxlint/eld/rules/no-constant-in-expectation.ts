import { defineRule } from "@oxlint/plugins"
import { expectationHolding, propertyName } from "../shared/expectations.ts"
import { isTestFile } from "../shared/files.ts"
import { importOrigin, memberPath } from "../shared/syntax.ts"

import type { ESTree, SourceCode } from "@oxlint/plugins"

const SCREAMING_CASE = /^[A-Z][A-Z0-9_]*$/

const isScreamingCase = (name: string): boolean => name.length >= 2 && SCREAMING_CASE.test(name)

const keysFunctions = new Set(["Object.keys", "Object.values", "Object.entries", "Record.keys", "Record.values"])

const arrayMethods = new Set(["toSorted", "sort", "toReversed", "reverse", "slice", "flat"])

const unwrapArray = (node: ESTree.Expression): ESTree.Expression => {
  if (
    node.type === "CallExpression"
    && node.callee.type === "MemberExpression"
    && node.callee.object.type !== "Super"
    && arrayMethods.has(propertyName(node.callee) ?? "")
  ) {
    return unwrapArray(node.callee.object)
  }

  const [element] = node.type === "ArrayExpression" ? node.elements : []

  if (node.type === "ArrayExpression" && node.elements.length === 1 && element?.type === "SpreadElement") {
    return unwrapArray(element.argument)
  }

  return node
}

const isImportedValue = (sourceCode: SourceCode, node: ESTree.Node): boolean => {
  const path = memberPath(node)
  const origin = path === undefined ? undefined : importOrigin(sourceCode, path.root)

  return path !== undefined && origin !== undefined && (path.names.length > 0 || origin.imported !== "*")
}

const isImportedData = (sourceCode: SourceCode, subject: ESTree.Expression): boolean => {
  const node = unwrapArray(subject)

  if (node.type !== "CallExpression") return isImportedValue(sourceCode, node)

  const callee = memberPath(node.callee)
  const [argument] = node.arguments

  return callee !== undefined
    && callee.names.length === 1
    && keysFunctions.has(`${callee.root.name}.${callee.names[0]}`)
    && node.arguments.length === 1
    && argument !== undefined
    && argument.type !== "SpreadElement"
    && isImportedValue(sourceCode, argument)
}

const readsSameMember = (subject: ESTree.Expression, name: string): boolean => {
  const path = memberPath(subject)

  return path !== undefined && path.names.at(-1) === name
}

const comparesSourceWithItself = (sourceCode: SourceCode, subject: ESTree.Expression, name: string): boolean =>
  isImportedData(sourceCode, subject) || readsSameMember(subject, name)

export const noConstantInExpectationRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow an imported SCREAMING_CASE constant in the expected value of an assertion."
    },
    messages: {
      circular:
        "Expecting {{constant}} restates the implementation, so this passes whatever value it holds. Assert behaviour instead. Only if it's a public wire contract that clients send or read, write the value as a literal; if eld/no-restated-constant then flags it, add `// oxlint-disable-next-line eld/no-restated-constant -- wire contract: <who sends or reads it>`."
    }
  },
  createOnce(context) {
    return {
      before: () => isTestFile(context.filename),
      MemberExpression(node) {
        const name = propertyName(node)

        if (name === undefined || !isScreamingCase(name) || node.object.type !== "Identifier") return

        if (importOrigin(context.sourceCode, node.object) === undefined) return

        const expectation = expectationHolding(node)

        if (expectation === undefined) return

        if (comparesSourceWithItself(context.sourceCode, expectation.subject, name)) return

        context.report({ node, messageId: "circular", data: { constant: `${node.object.name}.${name}` } })
      }
    }
  }
})
