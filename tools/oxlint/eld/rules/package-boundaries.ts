import { defineRule, type ESTree } from "@oxlint/plugins"
import { Predicate } from "effect"
import { posix, sep } from "node:path"

interface PackageLocation {
  readonly pkg: string
  readonly within: string
}

const packageLocation = (filename: string): PackageLocation | undefined => {
  const normalized = filename.split(sep).join("/")
  const match = /(?:^|\/)packages\/([^/]+)\/(.+)$/.exec(normalized)

  if (match === null || match[1] === undefined || match[2] === undefined) return undefined

  return { pkg: match[1], within: match[2] }
}

const escapesPackage = (within: string, specifier: string): boolean => {
  if (!specifier.startsWith(".")) return false

  const resolved = posix.normalize(posix.join(posix.dirname(within), specifier))

  return resolved === ".." || resolved.startsWith("../")
}

const workspaceTarget = (specifier: string): string | undefined => {
  if (specifier === "eld" || specifier.startsWith("eld/")) return "eld"

  const match = /^@eld\/([^/]+)(?:\/|$)/.exec(specifier)

  return match?.[1]
}

interface StringSource {
  readonly node: ESTree.Node
  readonly value: string
}

const stringSource = (node: ESTree.Node | null | undefined): StringSource | undefined => {
  if (node === null || node === undefined || node.type !== "Literal") return undefined

  return Predicate.isString(node.value) ? { node, value: node.value } : undefined
}

export const packageBoundariesRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Enforce package architecture boundaries across packages/sdk, packages/eld, and extension packages."
    },
    messages: {
      relativeEscape:
        "Relative import `{{specifier}}` escapes `packages/{{pkg}}`. Import workspace packages by name, and respect package boundaries.",
      sdkDependency: "`@eld/sdk` is the leaf extension SDK and cannot import `{{specifier}}`.",
      coreImportsExtension: "`packages/eld` is provider-agnostic and cannot import extension `{{specifier}}`.",
      crossExtension:
        "Extension `packages/{{pkg}}` cannot import sibling extension `{{specifier}}`. Extensions are independent; compose workflows in local skills or jobs instead."
    }
  },
  createOnce(context) {
    let location: PackageLocation | undefined

    const check = (sourceNode: ESTree.Node | null | undefined) => {
      if (location === undefined) return

      const literal = stringSource(sourceNode)

      if (literal === undefined) return

      const specifier = literal.value
      const { pkg, within } = location

      if (escapesPackage(within, specifier)) {
        context.report({ node: literal.node, messageId: "relativeEscape", data: { pkg, specifier } })

        return
      }

      const target = workspaceTarget(specifier)

      if (target === undefined || target === pkg) return

      if (pkg === "sdk") {
        context.report({ node: literal.node, messageId: "sdkDependency", data: { specifier } })

        return
      }

      if (pkg === "eld") {
        if (target === "sdk") return

        context.report({ node: literal.node, messageId: "coreImportsExtension", data: { specifier } })

        return
      }

      if (target === "sdk" || target === "eld") return

      context.report({ node: literal.node, messageId: "crossExtension", data: { pkg, specifier } })
    }

    return {
      before: () => {
        location = packageLocation(context.filename)

        return location !== undefined
      },
      ImportDeclaration(node) {
        check(node.source)
      },
      ExportNamedDeclaration(node) {
        check(node.source)
      },
      ExportAllDeclaration(node) {
        check(node.source)
      },
      ImportExpression(node) {
        check(node.source)
      }
    }
  }
})
