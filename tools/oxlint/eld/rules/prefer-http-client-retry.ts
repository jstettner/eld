import { defineRule, type ESTree } from "@oxlint/plugins"
import { isPackageSource, isTestFile } from "../shared/files.ts"
import { type Identifier, importOrigin, isEffectModule } from "../shared/syntax.ts"

const REASON_TAGS: ReadonlySet<unknown> = new Set(["TransportError", "StatusCodeError"])

const EQUALITY: ReadonlySet<string> = new Set(["===", "!==", "==", "!="])

const PREDICATES: ReadonlySet<string> = new Set(["isTransientError", "isTransientResponse"])

const isReasonTag = (node: ESTree.Node): boolean => node.type === "Literal" && REASON_TAGS.has(node.value)

const calleeName = (callee: ESTree.Node): string | undefined => {
  if (callee.type === "Identifier") return callee.name

  return callee.type === "MemberExpression" && !callee.computed && callee.property.type === "Identifier"
    ? callee.property.name
    : undefined
}

const isNumber = (node: ESTree.Node, value: number): boolean => node.type === "Literal" && node.value === value

const isStatus = (node: ESTree.Node): boolean =>
  node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier"
  && node.property.name === "status"

const isTransientBound = (operator: string, status: ESTree.Node, bound: ESTree.Node, flipped: boolean): boolean => {
  if (!isStatus(status)) return false

  if (EQUALITY.has(operator)) return isNumber(bound, 408) || isNumber(bound, 429)

  const atLeast = flipped ? "<=" : ">="
  const above = flipped ? "<" : ">"

  return (operator === atLeast && isNumber(bound, 500)) || (operator === above && isNumber(bound, 499))
}

const isHttpClient = (origin: ReturnType<typeof importOrigin>): boolean =>
  origin !== undefined
  && ((origin.source === "effect/http" && origin.imported === "HttpClient")
    || (origin.source === "effect/http/HttpClient" && origin.imported === "*"))

export const preferHttpClientRetryRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow hand-written HTTP retry policy in package source; use `HttpClient.timeout` and `retryTransient`."
    },
    messages: {
      reasonTag:
        "This classifies an `HttpClientError` by its reason's `_tag`, writing Effect's transient policy by hand. Ask `HttpClient.isTransientError(error)` whether a failure may pass when tried again, or `HttpClient.isTransientResponse(response)` of a status.",
      status:
        "This compares a status with 408, 429 or 5xx, writing Effect's transient policy by hand. Use `HttpClient.isTransientResponse(response)`, or `HttpClient.isTransientError(error)` of a failure.",
      effectRetry:
        "Put the retry and timeout on the client instead of around each call: `HttpClient.filterStatusOk`, then `HttpClient.timeout(duration)` before `HttpClient.retryTransient({ times, schedule })`, so each try has its own budget; classify what still fails with `HttpClient.isTransientError`."
    }
  },
  createOnce(context) {
    let holdsClient = false
    let retries: Array<ESTree.Node> = []

    const usesClient = (object: Identifier, member: string) => {
      if (!PREDICATES.has(member) && isHttpClient(importOrigin(context.sourceCode, object))) holdsClient = true
    }

    return {
      before: () => {
        holdsClient = false
        retries = []

        return isPackageSource(context.filename) && !isTestFile(context.filename)
      },
      CallExpression(node) {
        if (calleeName(node.callee) === "isTagged" && node.arguments.some(isReasonTag)) {
          context.report({ node, messageId: "reasonTag" })
        }
      },
      BinaryExpression(node) {
        if (EQUALITY.has(node.operator) && (isReasonTag(node.left) || isReasonTag(node.right))) {
          context.report({ node, messageId: "reasonTag" })

          return
        }

        if (
          isTransientBound(node.operator, node.left, node.right, false)
          || isTransientBound(node.operator, node.right, node.left, true)
        ) {
          context.report({ node, messageId: "status" })
        }
      },
      SwitchCase(node) {
        if (node.test !== null && isReasonTag(node.test)) context.report({ node, messageId: "reasonTag" })
      },
      MemberExpression(node) {
        if (node.computed || node.property.type !== "Identifier" || node.object.type !== "Identifier") return

        usesClient(node.object, node.property.name)

        if (
          (node.property.name === "retry" || node.property.name === "timeout")
          && isEffectModule(context.sourceCode, node.object, "Effect")
        ) {
          retries.push(node)
        }
      },
      TSQualifiedName(node) {
        if (node.left.type === "Identifier") usesClient(node.left, node.right.name)
      },
      "Program:exit"() {
        if (!holdsClient) return

        for (const node of retries) context.report({ node, messageId: "effectRetry" })
      }
    }
  }
})
