import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { basename, dirname, join, relative, sep } from "node:path"

interface Constant {
  readonly module: string
  readonly name: string
  readonly path: string
  readonly file: string
}

export type ConstantIndex = ReadonlyMap<string, ReadonlyArray<Constant>>

const IDENTIFIER = String.raw`[A-Za-z_$][\w$]*`

const TYPE_ANNOTATION = String.raw`(?::[^=\n]*)?`

const DOUBLE_QUOTED = String.raw`"(?:[^"\\\n]|\\.)*"`

const SINGLE_QUOTED = String.raw`'(?:[^'\\\n]|\\.)*'`

const TEMPLATE_WITHOUT_SUBSTITUTIONS = "`[^`$\\\\]*`"

const SUMS_OF_PRODUCTS = String.raw`[\d_.]+(?:\s*[*+]\s*[\d_.]+)*`

const LITERAL = [DOUBLE_QUOTED, SINGLE_QUOTED, TEMPLATE_WITHOUT_SUBSTITUTIONS, SUMS_OF_PRODUCTS].join("|")

const AS_CONST_OR_SATISFIES = String.raw`(?:as const|satisfies [^\n;]*)?`

const LITERAL_DECLARATION = new RegExp(
  String.raw`^export const (${IDENTIFIER})\s*${TYPE_ANNOTATION}=\s*(${LITERAL})\s*${AS_CONST_OR_SATISFIES}\s*;?\s*$`,
  "gm"
)

const NUMBER = new RegExp(`^${SUMS_OF_PRODUCTS}$`)

const evaluate = (expression: string): number =>
  expression.split("+").reduce(
    (sum, term) =>
      sum + term.split("*").reduce((product, factor) => product * Number(factor.trim().replaceAll("_", "")), 1),
    0
  )

const unquote = (literal: string): string | undefined => {
  const body = literal.slice(1, -1)

  if (literal.startsWith("\"")) {
    try {
      return JSON.parse(literal)
    } catch {
      return undefined
    }
  }

  return body.includes("\\") ? undefined : body
}

const distinctiveKey = (value: string): string | undefined => {
  if (NUMBER.test(value)) {
    const number = evaluate(value)

    return Number.isFinite(number) && String(Math.trunc(Math.abs(number))).length >= 4
      ? JSON.stringify(number)
      : undefined
  }

  const text = unquote(value)

  if (text === undefined) return undefined

  return text.length >= 7 || /[/:.]/.test(text) ? JSON.stringify(text) : undefined
}

const sourceFiles = (dir: string): ReadonlyArray<string> =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)

    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourceFiles(path)

    return entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts") ? [path] : []
  })

const moduleName = (file: string): string => {
  const name = basename(file, ".ts")

  return name === "index" ? basename(dirname(file)) : name
}

const build = (root: string): ConstantIndex => {
  const index = new Map<string, Array<Constant>>()
  const packages = join(root, "packages")

  for (const pkg of readdirSync(packages)) {
    const src = join(packages, pkg, "src")

    if (!existsSync(src) || !statSync(src).isDirectory()) continue

    for (const file of sourceFiles(src)) {
      for (const match of readFileSync(file, "utf8").matchAll(LITERAL_DECLARATION)) {
        const [, name, value] = match

        if (name === undefined || value === undefined) continue

        const key = distinctiveKey(value)

        if (key === undefined) continue

        const constant = { module: moduleName(file), name, path: relative(root, file).split(sep).join("/"), file }

        index.set(key, [...(index.get(key) ?? []), constant])
      }
    }
  }

  return index
}

const repoRoot = (start: string): string | undefined => {
  let dir = start

  while (!existsSync(join(dir, "packages"))) {
    const parent = dirname(dir)

    if (parent === dir) return undefined

    dir = parent
  }

  return dir
}

const indexesThisLintRun = new Map<string, ConstantIndex>()

export const forFile = (filename: string): ConstantIndex => {
  const root = repoRoot(dirname(filename))

  if (root === undefined) return new Map()

  const cached = indexesThisLintRun.get(root)

  if (cached !== undefined) return cached

  const index = build(root)

  indexesThisLintRun.set(root, index)

  return index
}
