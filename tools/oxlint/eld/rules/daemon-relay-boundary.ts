import { defineRule, type ESTree } from "@oxlint/plugins"
import { Predicate } from "effect"
import { existsSync, readFileSync, statSync } from "node:fs"
import { basename, dirname, posix, resolve, sep } from "node:path"
import { memberPath } from "../shared/syntax.ts"

const RELAY_SPECIFIER = "eld/Relay"

const SESSION_PATHS = new Set(["/usr/bin/open", "/usr/bin/shortcuts", "/usr/bin/security"])

const SESSION_PROGRAMS = new Set(["open", "shortcuts", "security"])

const SPAWN_FUNCTIONS = new Set(["spawn", "spawnSync", "execFile", "execFileSync"])

const DAEMON_CALLS = new Set(["sensor", "make", "rpcs"])

const EXTENSION_CALL = "runtime"

interface PackageLocation {
  readonly pkg: string
  readonly within: string
}

const packageLocation = (filename: string): PackageLocation | undefined => {
  const normalized = filename.split(sep).join("/")
  const match = /(?:^|\/)packages\/([^/]+)\/src\/(.+)$/.exec(normalized)

  if (match === null || match[1] === undefined || match[2] === undefined) return undefined

  return { pkg: match[1], within: match[2] }
}

const isExtensionPackage = (location: PackageLocation | undefined): location is PackageLocation =>
  location !== undefined && location.pkg !== "eld" && location.pkg !== "sdk"

interface StringSource {
  readonly node: ESTree.Node
  readonly value: string
}

const stringLiteral = (node: ESTree.Node | null | undefined): StringSource | undefined => {
  if (node === null || node === undefined || node.type !== "Literal") return undefined

  return Predicate.isString(node.value) ? { node, value: node.value } : undefined
}

const isTypeOnlyImport = (node: ESTree.ImportDeclaration): boolean => {
  if (node.importKind === "type") return true

  return node.specifiers.length > 0
    && node.specifiers.every((specifier) => specifier.type === "ImportSpecifier" && specifier.importKind === "type")
}

const isTypeOnlyExportNamed = (node: ESTree.ExportNamedDeclaration): boolean => {
  if (node.exportKind === "type") return true

  return node.specifiers.length > 0 && node.specifiers.every((specifier) => specifier.exportKind === "type")
}

interface FileFacts {
  readonly importsRelay: boolean
  readonly relativeImports: ReadonlyArray<string>
  readonly sessionLaunch: string | undefined
}

const FROM_STATEMENT = /(?:^|\n)\s*(?:import|export)\s+([\s\S]*?)\s+from\s+["']([^"']+)["']/g

const DYNAMIC_IMPORT = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g

const SESSION_PATH_LITERAL = /["'](\/usr\/bin\/(?:open|shortcuts|security))["']/

const SESSION_SPAWN_LITERAL =
  /\b(?:ChildProcess\.make|spawn|spawnSync|execFile|execFileSync)\s*\(\s*["'](open|shortcuts|security)["']/

const isTypeOnlyClause = (clause: string): boolean => {
  const trimmed = clause.trim()

  if (trimmed.startsWith("type ")) return true

  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return false

  const entries = trimmed.slice(1, -1).split(",").map((part) => part.trim()).filter((part) => part !== "")

  return entries.length > 0 && entries.every((entry) => entry.startsWith("type "))
}

const scanText = (text: string): FileFacts => {
  let importsRelay = false
  const relativeImports: Array<string> = []

  for (const match of text.matchAll(FROM_STATEMENT)) {
    const clause = match[1]
    const specifier = match[2]

    if (clause === undefined || specifier === undefined || isTypeOnlyClause(clause)) continue

    if (specifier === RELAY_SPECIFIER) importsRelay = true
    else if (specifier.startsWith(".")) relativeImports.push(specifier)
  }

  for (const match of text.matchAll(DYNAMIC_IMPORT)) {
    const specifier = match[1]

    if (specifier === undefined) continue

    if (specifier === RELAY_SPECIFIER) importsRelay = true
    else if (specifier.startsWith(".")) relativeImports.push(specifier)
  }

  const pathMatch = SESSION_PATH_LITERAL.exec(text)
  const spawnMatch = SESSION_SPAWN_LITERAL.exec(text)
  const sessionLaunch = pathMatch?.[1] ?? spawnMatch?.[1]

  return { importsRelay, relativeImports, sessionLaunch }
}

const fileCache = new Map<string, { readonly mtimeMs: number; readonly facts: FileFacts }>()

const readFacts = (file: string): FileFacts | undefined => {
  if (!existsSync(file)) return undefined

  const stat = statSync(file)

  if (!stat.isFile()) return undefined

  const cached = fileCache.get(file)

  if (cached !== undefined && cached.mtimeMs === stat.mtimeMs) return cached.facts

  const facts = scanText(readFileSync(file, "utf8"))

  fileCache.set(file, { mtimeMs: stat.mtimeMs, facts })

  return facts
}

const resolveRelative = (fromFile: string, specifier: string): string | undefined => {
  const base = resolve(dirname(fromFile), specifier)

  for (const candidate of [base, `${base}.ts`, resolve(base, "index.ts")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  }

  return undefined
}

const displayFile = (file: string): string => {
  const location = packageLocation(file)

  return location === undefined ? basename(file) : posix.join("src", location.within)
}

const findTransitiveRelay = (fromFile: string, specifier: string): string | undefined => {
  const first = resolveRelative(fromFile, specifier)

  if (first === undefined) return undefined

  const visited = new Set<string>([resolve(fromFile)])
  const queue: Array<string> = [first]

  while (queue.length > 0) {
    const current = queue.shift()!

    if (visited.has(current)) continue

    visited.add(current)

    const facts = readFacts(current)

    if (facts === undefined) continue

    if (facts.importsRelay) return displayFile(current)

    for (const nextSpecifier of facts.relativeImports) {
      const next = resolveRelative(current, nextSpecifier)

      if (next !== undefined && !visited.has(next)) queue.push(next)
    }
  }

  return undefined
}

const findTransitiveSessionLaunch = (
  fromFile: string,
  specifier: string
): { readonly program: string; readonly via: string } | undefined => {
  const first = resolveRelative(fromFile, specifier)

  if (first === undefined) return undefined

  const visited = new Set<string>([resolve(fromFile)])
  const queue: Array<string> = [first]

  while (queue.length > 0) {
    const current = queue.shift()!

    if (visited.has(current)) continue

    visited.add(current)

    const facts = readFacts(current)

    if (facts === undefined) continue

    if (facts.sessionLaunch !== undefined) return { program: facts.sessionLaunch, via: displayFile(current) }

    for (const nextSpecifier of facts.relativeImports) {
      const next = resolveRelative(current, nextSpecifier)

      if (next !== undefined && !visited.has(next)) queue.push(next)
    }
  }

  return undefined
}

const isSpawnCallee = (callee: ESTree.Expression): boolean => {
  const path = memberPath(callee)

  if (path === undefined) return false

  if (path.names.length === 0) return SPAWN_FUNCTIONS.has(path.root.name)

  return path.names.length === 1 && path.root.name === "ChildProcess" && path.names[0] === "make"
}

export const daemonRelayBoundaryRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Enforce the daemon relay boundary: daemon modules never call eld/Relay (avoiding recursive RPC) and pi extensions never reach macOS GUI-session launches directly."
    },
    messages: {
      daemonDirectRelay:
        "Daemon module cannot import `eld/Relay`. It already runs inside the daemon and must execute directly to avoid recursive RPC.",
      daemonTransitiveRelay:
        "Daemon module reaches `eld/Relay` through `{{via}}`. Daemon code already runs inside the daemon and must execute directly to avoid recursive RPC.",
      extensionDirectSessionLaunch:
        "Pi extension launches a macOS session-dependent program (`{{program}}`). Register an `RpcGroup` on `src/eld.ts` (`Extension.rpcs`) and call it through `eld/Relay` so it runs in the daemon's GUI login session.",
      extensionTransitiveSessionLaunch:
        "Pi extension reaches a macOS session-dependent launch (`{{program}}` in `{{via}}`). Register an `RpcGroup` on `src/eld.ts` (`Extension.rpcs`) and call it through `eld/Relay` so it runs in the daemon's GUI login session."
    }
  },
  createOnce(context) {
    let location: PackageLocation | undefined
    let isDaemon = false
    let isPiExtension = false
    const runtimeImports: Array<StringSource> = []
    const directLaunches: Array<{ readonly node: ESTree.Node; readonly program: string }> = []

    const recordSource = (node: ESTree.Node | null | undefined) => {
      const literal = stringLiteral(node)

      if (literal !== undefined) runtimeImports.push(literal)
    }

    return {
      before: () => {
        location = packageLocation(context.filename)
        isDaemon = location?.within === "eld.ts"
        isPiExtension = false
        runtimeImports.length = 0
        directLaunches.length = 0

        return isExtensionPackage(location)
      },
      ImportDeclaration(node) {
        if (!isTypeOnlyImport(node)) recordSource(node.source)
      },
      ExportNamedDeclaration(node) {
        if (node.source !== null && !isTypeOnlyExportNamed(node)) recordSource(node.source)
      },
      ExportAllDeclaration(node) {
        if (node.exportKind !== "type") recordSource(node.source)
      },
      ImportExpression(node) {
        recordSource(node.source)
      },
      Literal(node) {
        if (Predicate.isString(node.value) && SESSION_PATHS.has(node.value)) {
          directLaunches.push({ node, program: node.value })
        }
      },
      CallExpression(node) {
        const path = memberPath(node.callee)

        if (path !== undefined && path.root.name === "Extension" && path.names.length === 1) {
          const method = path.names[0]

          if (method !== undefined && DAEMON_CALLS.has(method)) isDaemon = true

          if (method === EXTENSION_CALL) isPiExtension = true
        }

        if (isSpawnCallee(node.callee)) {
          const first = stringLiteral(node.arguments[0])

          if (first !== undefined && SESSION_PROGRAMS.has(first.value)) {
            directLaunches.push({ node: first.node, program: first.value })
          }
        }
      },
      "Program:exit"() {
        if (isDaemon) {
          for (const source of runtimeImports) {
            if (source.value === RELAY_SPECIFIER) {
              context.report({ node: source.node, messageId: "daemonDirectRelay" })
            } else if (source.value.startsWith(".")) {
              const via = findTransitiveRelay(context.filename, source.value)

              if (via !== undefined) {
                context.report({ node: source.node, messageId: "daemonTransitiveRelay", data: { via } })
              }
            }
          }
        }

        if (isPiExtension) {
          for (const launch of directLaunches) {
            context.report({
              node: launch.node,
              messageId: "extensionDirectSessionLaunch",
              data: { program: launch.program }
            })
          }

          for (const source of runtimeImports) {
            if (!source.value.startsWith(".")) continue

            const found = findTransitiveSessionLaunch(context.filename, source.value)

            if (found !== undefined) {
              context.report({
                node: source.node,
                messageId: "extensionTransitiveSessionLaunch",
                data: { program: found.program, via: found.via }
              })
            }
          }
        }
      }
    }
  }
})
