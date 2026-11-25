import { defineRule, type ESTree } from "@oxlint/plugins"

type Owner =
  | ESTree.ArrowFunctionExpression
  | ESTree.Function
  | ESTree.TSCallSignatureDeclaration
  | ESTree.TSConstructSignatureDeclaration
  | ESTree.TSConstructorType
  | ESTree.TSFunctionType
  | ESTree.TSMethodSignature

const DECODER = /^decodeUnknown/

const containsUnknown = (type: ESTree.TSType): boolean =>
  type.type === "TSUnknownKeyword"
  || (type.type === "TSParenthesizedType" && containsUnknown(type.typeAnnotation))
  || (type.type === "TSUnionType" && type.types.some(containsUnknown))

const bindingOf = (parameter: ESTree.ParamPattern): ESTree.Node | undefined => {
  if (parameter.type === "TSParameterProperty") return bindingOf(parameter.parameter)

  if (parameter.type === "AssignmentPattern") return bindingOf(parameter.left)

  if (parameter.type === "RestElement") return bindingOf(parameter.argument)

  return parameter.type === "Identifier" ? parameter : undefined
}

const annotationOf = (parameter: ESTree.ParamPattern): ESTree.TSTypeAnnotation | null | undefined => {
  if (parameter.type === "TSParameterProperty") return annotationOf(parameter.parameter)

  if (parameter.type === "RestElement") return parameter.typeAnnotation ?? annotationOf(parameter.argument)

  if (parameter.type === "AssignmentPattern") return parameter.typeAnnotation ?? annotationOf(parameter.left)

  return parameter.typeAnnotation
}

const isDecoder = (node: ESTree.Node): boolean => {
  if (node.type !== "CallExpression") return false
  const callee = node.callee

  return callee.type === "Identifier"
    ? DECODER.test(callee.name)
    : callee.type === "MemberExpression" && !callee.computed && callee.property.type === "Identifier"
      && DECODER.test(callee.property.name)
}

const decodersOf = (program: ESTree.Program): ReadonlySet<string> =>
  new Set(
    program.body.flatMap((statement) => {
      const declaration = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement

      return declaration?.type === "VariableDeclaration"
        ? declaration.declarations.flatMap((declarator) =>
          declarator.id.type === "Identifier" && declarator.init && isDecoder(declarator.init)
            ? [declarator.id.name]
            : []
        )
        : []
    })
  )

const isDecoded = (reference: ESTree.Node, decoders: ReadonlySet<string>): boolean => {
  const call = reference.parent

  return call?.type === "CallExpression" && call.arguments.length === 1 && call.arguments[0] === reference
    && (isDecoder(call.callee) || (call.callee.type === "Identifier" && decoders.has(call.callee.name)))
}

export const noUnknownParametersRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow `unknown` parameters, except a `cause`, a type predicate's subject, and a parser's input."
    },
    messages: {
      unknownParameter:
        "Parameter `{{parameter}}` leaves input unparsed. Accept a named domain type, or hand the parameter straight to a Schema decoder (`Schema.decodeUnknown*(S)(input)`): the parser at the I/O boundary."
    }
  },
  createOnce(context) {
    const check = (owner: Owner) => {
      for (const parameter of owner.params) {
        const annotation = annotationOf(parameter)

        if (annotation === null || annotation === undefined || !containsUnknown(annotation.typeAnnotation)) continue

        const binding = bindingOf(parameter)
        const name = binding?.type === "Identifier" ? binding.name : context.sourceCode.getText(parameter)
        const predicate = owner.returnType?.typeAnnotation

        const isPredicateSubject = predicate?.type === "TSTypePredicate"
          && predicate.parameterName.type === "Identifier" && predicate.parameterName.name === name

        if (name === "cause" || isPredicateSubject) continue

        const reads = "body" in owner && binding !== undefined
          ? context.sourceCode.getDeclaredVariables(owner).find((variable) => variable.name === name)?.references ?? []
          : []

        const decoders = decodersOf(context.sourceCode.ast)

        if (reads.length > 0 && reads.every(({ identifier }) => isDecoded(identifier, decoders))) continue

        context.report({ node: annotation.typeAnnotation, messageId: "unknownParameter", data: { parameter: name } })
      }
    }

    return {
      ArrowFunctionExpression: check,
      FunctionDeclaration: check,
      FunctionExpression: check,
      TSCallSignatureDeclaration: check,
      TSConstructSignatureDeclaration: check,
      TSConstructorType: check,
      TSDeclareFunction: check,
      TSEmptyBodyFunctionExpression: check,
      TSFunctionType: check,
      TSMethodSignature: check
    }
  }
})
