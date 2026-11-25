import { defineRule } from "@oxlint/plugins"
import { isPackageSource } from "../shared/files.ts"
import { importOrigin } from "../shared/syntax.ts"

const isHttpRouter = (origin: ReturnType<typeof importOrigin>, name: string): boolean =>
  origin === undefined
    ? name === "HttpRouter"
    : origin.source.startsWith("effect/")
      && (origin.imported === "HttpRouter" || (origin.imported === "*" && origin.source.endsWith("/HttpRouter")))

export const noProvideRequestRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow `HttpRouter.provideRequest` in package source; yield a handler's services in its group."
    },
    messages: {
      provideRequest:
        "Don't copy services into each request. Yield the service once in the handler group's build (`HttpApiBuilder.group(Api, \"x\", Effect.fn(function*(handlers) { const s = yield* S; … }))`), so it is a requirement of the group's layer, and provide it from the host with `Layer.provide`."
    }
  },
  createOnce(context) {
    return {
      before: () => isPackageSource(context.filename),
      MemberExpression(node) {
        if (
          node.computed || node.property.type !== "Identifier" || node.property.name !== "provideRequest"
          || node.object.type !== "Identifier"
        ) return

        if (isHttpRouter(importOrigin(context.sourceCode, node.object), node.object.name)) {
          context.report({ node, messageId: "provideRequest" })
        }
      },
      ImportSpecifier(node) {
        const imported = node.imported.type === "Identifier" ? node.imported.name : node.imported.value
        const source = node.parent?.type === "ImportDeclaration" ? node.parent.source.value : ""

        if (imported === "provideRequest" && source.startsWith("effect/") && source.endsWith("/HttpRouter")) {
          context.report({ node, messageId: "provideRequest" })
        }
      }
    }
  }
})
