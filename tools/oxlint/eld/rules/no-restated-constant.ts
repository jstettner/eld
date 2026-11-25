import { defineRule } from "@oxlint/plugins"
import * as ConstantIndex from "../shared/constants.ts"
import { expectationHolding } from "../shared/expectations.ts"
import { isTestFile } from "../shared/files.ts"
import { literalKey } from "../shared/syntax.ts"

import type { ESTree } from "@oxlint/plugins"

const moduleSyntax = new Set([
  "ImportDeclaration",
  "ExportNamedDeclaration",
  "ExportAllDeclaration",
  "ImportExpression",
  "ImportAttribute",
  "ImportSpecifier",
  "ExportSpecifier",
  "TSExternalModuleReference",
  "TSImportType"
])

const isModuleSyntax = (node: ESTree.Node): boolean => {
  const parent = node.parent

  return parent !== null && moduleSyntax.has(parent.type)
}

export const noRestatedConstantRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow test literals that restate the value of a constant exported from a package's source."
    },
    messages: {
      restatedInput:
        "This is {{constants}}. If the test needs the source's value, import the constant; otherwise use a distinct dummy, so the fixture doesn't depend on the source.",
      restatedExpectation:
        "This expects {{constants}}'s value. Don't import the constant (that's circular: see eld/no-constant-in-expectation). Assert behaviour instead. Only if it's a public wire contract that clients send or read, keep the literal with `// oxlint-disable-next-line eld/no-restated-constant -- wire contract: <who sends or reads it>`."
    }
  },
  createOnce(context) {
    const check = (node: ESTree.Node) => {
      const key = literalKey(node)

      if (key === undefined) return

      const constants = ConstantIndex.forFile(context.filename)
        .get(key)
        ?.filter((constant) => constant.file !== context.filename)

      if (constants === undefined || constants.length === 0 || isModuleSyntax(node)) return

      const named = constants.map((constant) => `${constant.module}.${constant.name} (${constant.path})`).join(" or ")

      const messageId = expectationHolding(node) === undefined ? "restatedInput" : "restatedExpectation"

      context.report({ node, messageId, data: { constants: named } })
    }

    return { before: () => isTestFile(context.filename), Literal: check, TemplateLiteral: check }
  }
})
