import { defineRule, type ESTree, type SourceCode } from "@oxlint/plugins"
import { isPackageSource } from "../shared/files.ts"
import { type Identifier, importOrigin, isEffectModule, memberPath, resolve } from "../shared/syntax.ts"

const SCHEMA_DECODERS: ReadonlySet<string> = new Set(
  ["decode", "decodeUnknown"].flatMap((prefix) =>
    ["Effect", "Exit", "Option", "Promise", "Result", "Sync"].map((result) => `${prefix}${result}`)
  )
)

const isSqlQuery = (node: ESTree.Node): boolean => {
  if (node.type !== "TaggedTemplateExpression") return false

  const tag = node.tag

  return (tag.type === "Identifier" && tag.name === "sql")
    || (tag.type === "MemberExpression" && !tag.computed && tag.property.type === "Identifier"
      && tag.property.name === "sql")
}

const isDecodeFunction = (node: ESTree.Node, sourceCode: SourceCode): boolean => {
  if (node.type === "Identifier") {
    const origin = importOrigin(sourceCode, node)

    return origin !== undefined && (origin.source === "effect" || origin.source === "effect/Schema")
      && SCHEMA_DECODERS.has(origin.imported)
  }

  const path = memberPath(node)

  return path !== undefined && path.names.length === 1 && SCHEMA_DECODERS.has(path.names[0] ?? "")
    && isEffectModule(sourceCode, path.root, "Schema")
}

const returned = (node: ESTree.Node): ESTree.Node | undefined => {
  if (
    node.type !== "ArrowFunctionExpression" && node.type !== "FunctionExpression"
    && node.type !== "FunctionDeclaration"
  ) return undefined

  const body = node.body

  if (body === null || body === undefined) return undefined

  if (body.type !== "BlockStatement") return body

  const [statement] = body.body

  return body.body.length === 1 && statement?.type === "ReturnStatement" ? statement.argument ?? undefined : undefined
}

const isDecoder = (node: ESTree.Node, sourceCode: SourceCode, seen: Set<ESTree.Node> = new Set()): boolean => {
  if (seen.has(node)) return false

  seen.add(node)

  if (node.type === "CallExpression") {
    return isDecodeFunction(node.callee, sourceCode) || isDecoder(node.callee, sourceCode, seen)
      || (node.callee.type === "Identifier" && isDecoderHelper(node.callee, sourceCode, seen))
  }

  if (node.type !== "Identifier") return false

  return definitions(node, sourceCode).some((definition) => {
    if (definition.type !== "VariableDeclarator" || definition.init === null) return false

    return definition.init.type === "CallExpression" && isDecoder(definition.init, sourceCode, seen)
  })
}

const isDecoderHelper = (identifier: Identifier, sourceCode: SourceCode, seen: Set<ESTree.Node>): boolean =>
  definitions(identifier, sourceCode).some((definition) => {
    const fn = definition.type === "VariableDeclarator" ? definition.init : definition
    const body = fn === null ? undefined : returned(fn)

    return body !== undefined && isDecoder(body, sourceCode, seen)
  })

const definitions = (identifier: Identifier, sourceCode: SourceCode): ReadonlyArray<ESTree.Node> =>
  (resolve(sourceCode, identifier)?.defs ?? []).flatMap((def) =>
    def.type === "Variable" || def.type === "FunctionName" ? [def.node] : []
  )

const decodesArguments = (call: ESTree.CallExpression, sourceCode: SourceCode): boolean =>
  !isDecodeFunction(call.callee, sourceCode) && isDecoder(call, sourceCode)

const isEffectFlatMap = (node: ESTree.Node, sourceCode: SourceCode): boolean => {
  if (node.type !== "CallExpression") return false

  const path = memberPath(node.callee)

  return path !== undefined && path.names.length === 1 && path.names[0] === "flatMap"
    && isEffectModule(sourceCode, path.root, "Effect")
}

const isSqlInitializer = (node: ESTree.Node): boolean => {
  const run = (node.type === "YieldExpression" && node.delegate) || node.type === "AwaitExpression"
    ? node.argument
    : node

  if (run === null || run === undefined) return false

  if (
    run.type === "CallExpression" && run.callee.type === "MemberExpression" && !run.callee.computed
    && run.callee.property.type === "Identifier" && run.callee.property.name === "pipe"
  ) {
    return isSqlQuery(run.callee.object)
  }

  return isSqlQuery(run)
}

export const preferSqlSchemaRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow decoding a `sql` query's rows by hand; declare the query with `SqlSchema`."
    },
    messages: {
      handDecodedRows:
        "This decodes a `sql` query's rows by hand. Declare the query with `SqlSchema` from `effect/sql` instead: `SqlSchema.findAll` for many rows, `findOne` for exactly one, `findOneOption` when the row may be missing, as `{ Request, Result, execute: (request) => sql`…` }`, with `Request: Schema.Void` when it takes no input. A row that doesn't decode means the table and the code disagree, so make it a defect with `Effect.catchTag(\"SchemaError\", Effect.die)`."
    }
  },
  createOnce(context) {
    return {
      before: () => isPackageSource(context.filename),
      CallExpression(node) {
        const callee = node.callee

        if (
          callee.type !== "MemberExpression" || callee.computed || callee.property.type !== "Identifier"
          || callee.property.name !== "pipe" || !isSqlQuery(callee.object)
        ) {
          return
        }

        if (
          node.arguments.some((argument) =>
            isEffectFlatMap(argument, context.sourceCode) || isDecoder(argument, context.sourceCode)
          )
        ) {
          context.report({ node, messageId: "handDecodedRows" })
        }
      },
      VariableDeclarator(node) {
        if (node.id.type !== "Identifier" || node.init === null || !isSqlInitializer(node.init)) return

        for (const variable of context.sourceCode.getDeclaredVariables(node)) {
          for (const reference of variable.references) {
            const call = reference.identifier.parent

            if (
              call?.type === "CallExpression" && call.arguments.some((argument) => argument === reference.identifier)
              && decodesArguments(call, context.sourceCode)
            ) {
              context.report({ node: call, messageId: "handDecodedRows" })
            }
          }
        }
      }
    }
  }
})
