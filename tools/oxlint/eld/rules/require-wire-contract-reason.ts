import { defineRule } from "@oxlint/plugins"

const wireContractRules = new Set([
  "eld/no-restated-constant",
  "eld/no-constant-in-expectation",
  "eld/no-constant-pin"
])

const DIRECTIVE = /^\s*(?:oxlint|eslint)-disable(?:-next-line|-line)?(?:\s+([\s\S]*))?$/

const REASON = /^wire contract:\s*\S/

const unreasonedRules = (comment: string): ReadonlyArray<string> => {
  const match = DIRECTIVE.exec(comment)

  if (match === null) return []

  const [names = "", ...reason] = (match[1] ?? "").split("--")

  if (REASON.test(reason.join("--").trim())) return []

  return names.split(",").map((name) => name.trim()).filter((name) => wireContractRules.has(name))
}

export const requireWireContractReasonRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require a `wire contract: …` reason on every disable of a test-restatement rule."
    },
    messages: {
      missingReason:
        "Disabling {{rule}} is only for a public wire contract: add `-- wire contract: <who sends or reads it>`. Otherwise fix the test as the rule's message says."
    }
  },
  createOnce(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          for (const rule of unreasonedRules(comment.value)) {
            context.report({ node: comment, messageId: "missingReason", data: { rule } })
          }
        }
      }
    }
  }
})
