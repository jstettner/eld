import { defineRule, type ESTree, type SourceCode } from "@oxlint/plugins"
import { isPackageSource } from "../shared/files.ts"
import { importOrigin, isEffectModule, memberPath } from "../shared/syntax.ts"

const Kind = { error: "error", service: "service", foreign: "foreign" } as const

const isPackageImport = (source: string): boolean =>
  !source.startsWith(".") && !source.startsWith("/") && source !== "effect" && !source.startsWith("effect/")

const kindOf = (sourceCode: SourceCode, superClass: ESTree.Expression | null): keyof typeof Kind | undefined => {
  let node: ESTree.Node | null = superClass

  while (node !== null && node.type === "CallExpression") node = node.callee

  const path = node === null ? undefined : memberPath(node)

  if (path === undefined || path.names.length !== 1) return undefined

  if (path.names[0] === "TaggedError" && isEffectModule(sourceCode, path.root, "Schema")) return "error"

  if (path.names[0] === "Service" && isEffectModule(sourceCode, path.root, "Context")) return "service"

  return undefined
}

const foreignBase = (sourceCode: SourceCode, superClass: ESTree.Expression | null): boolean => {
  const path = superClass === null ? undefined : memberPath(superClass)
  const origin = path === undefined ? undefined : importOrigin(sourceCode, path.root)

  return origin !== undefined && isPackageImport(origin.source)
}

const keyName = (member: ESTree.MethodDefinition | ESTree.PropertyDefinition): string | undefined =>
  member.key.type === "Identifier" ? member.key.name : undefined

const allowed = (kind: keyof typeof Kind, member: ESTree.ClassElement): boolean => {
  if (kind === "foreign") return true

  if (kind === "error") {
    return member.type === "MethodDefinition" && member.kind === "get" && keyName(member) === "message"
  }

  return member.type === "PropertyDefinition" && member.static && keyName(member) === "layer"
}

export const onlyEffectClassesRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Allow only Effect's declaration classes, `Schema.TaggedError` and `Context.Service`, holding only a `message` getter or a static `layer`, and subclasses an outside package's API requires."
    },
    messages: {
      class:
        "Code is data and functions over it. The only classes are the ones Effect declares that way (`Schema.TaggedError`, `Context.Service`) and subclasses an outside package's API requires. Write this as a schema and functions instead.",
      member:
        "A `Schema.TaggedError` holds only fields and a `message` getter derived from them, and a `Context.Service` only a static `layer`. Move this into a function beside the class."
    }
  },
  createOnce(context) {
    const check = (node: ESTree.Class) => {
      const kind = kindOf(context.sourceCode, node.superClass)
        ?? (foreignBase(context.sourceCode, node.superClass) ? "foreign" : undefined)

      if (kind === undefined) {
        context.report({ node, messageId: "class" })

        return
      }

      for (const member of node.body.body) {
        if (!allowed(kind, member)) context.report({ node: member, messageId: "member" })
      }
    }

    return {
      before: () => isPackageSource(context.filename),
      ClassDeclaration: check,
      ClassExpression: check
    }
  }
})
