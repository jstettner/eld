import { defineRule } from "@oxlint/plugins"
import { isPackageSource } from "../shared/files.ts"
import { importOrigin, isEffectModule, memberPath } from "../shared/syntax.ts"

const RUNS = /^run[A-Z]/

const isEntryPoint = (filename: string): boolean =>
  /\/packages\/[^/]+\/src\/bin\.ts$/.test(filename.split("\\").join("/"))

export const noRunOutsideEntryRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow running an effect (`Effect.run*`) anywhere in package source but a package's `src/bin.ts`."
    },
    messages: {
      run:
        "`Effect.{{name}}` runs an effect outside a package's entry point, which rebuilds its layer on every call and leaves nothing to dispose. Inside Effect code, compose instead of running. Where code that isn't Effect calls in (a pi extension's handlers and tools, a framework hook), build one runtime at module level, `const runtime = ManagedRuntime.make(layer)`, call `runtime.runPromise(effect)`, and dispose it when the host shuts down (reference/effect/ai-docs/src/04_integration/10_managed-runtime.ts)."
    }
  },
  createOnce(context) {
    return {
      before: () => isPackageSource(context.filename) && !isEntryPoint(context.filename),
      MemberExpression(node) {
        const path = memberPath(node)
        const name = path?.names[0]

        if (
          path !== undefined
          && path.names.length === 1
          && name !== undefined
          && RUNS.test(name)
          && isEffectModule(context.sourceCode, path.root, "Effect")
        ) {
          context.report({ node, messageId: "run", data: { name } })
        }
      },
      Identifier(node) {
        if (!RUNS.test(node.name) || node.parent.type === "ImportSpecifier") return

        const origin = importOrigin(context.sourceCode, node)

        if (origin !== undefined && origin.source === "effect/Effect" && RUNS.test(origin.imported)) {
          context.report({ node, messageId: "run", data: { name: origin.imported } })
        }
      }
    }
  }
})
