import { defineRule } from "@oxlint/plugins"
import * as ConstantIndex from "../shared/constants.ts"
import { isTestFile } from "../shared/files.ts"
import { assertionOf, isLiteralLike, memberPath } from "../shared/syntax.ts"

const equalityMatchers = new Set(["toBe", "toEqual", "toStrictEqual"])

const SCREAMING_CASE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/

export const noConstantPinRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow asserting that an exported constant equals a literal."
    },
    messages: {
      pinned:
        "Asserting that {{constant}} equals a literal restates the source. Assert behaviour that depends on the constant instead. Only if its value is a public wire contract that clients send or read, expect the literal in what the code under test returns (not on {{constant}}); if eld/no-restated-constant then flags it, add `// oxlint-disable-next-line eld/no-restated-constant -- wire contract: <who sends or reads it>`."
    }
  },
  createOnce(context) {
    const isIndexed = (module: string, name: string): boolean => {
      for (const constants of ConstantIndex.forFile(context.filename).values()) {
        if (constants.some((constant) => constant.module === module && constant.name === name)) return true
      }

      return false
    }

    return {
      before: () => isTestFile(context.filename),
      CallExpression(node) {
        const assertion = assertionOf(node)

        if (assertion === undefined || !equalityMatchers.has(assertion.matcher)) return

        const [expected] = assertion.expected

        if (assertion.expected.length !== 1 || expected === undefined || !isLiteralLike(expected)) return

        const path = memberPath(assertion.subject)
        const [name] = path?.names ?? []

        if (path === undefined || path.names.length !== 1 || name === undefined) return

        if (SCREAMING_CASE.test(name) || isIndexed(path.root.name, name)) {
          context.report({ node, messageId: "pinned", data: { constant: `${path.root.name}.${name}` } })
        }
      }
    }
  }
})
