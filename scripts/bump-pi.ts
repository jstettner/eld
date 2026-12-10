import { Schema } from "effect"
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"

const PI_PACKAGE = "@earendil-works/pi-coding-agent"

const PI_ENTRIES = /("@earendil-works\/pi-(?:coding-agent|tui)": ")([^"]+)(")/g

const VERSION = /^(\d+)\.(\d+)\.(\d+)$/

const SYMBOL = /^(?=.*[A-Z._-])[\w$.-]{4,}$/

export interface Breaking {
  readonly version: string
  readonly text: string
}

const parseVersion = (version: string): ReadonlyArray<number> | undefined => {
  const match = VERSION.exec(version)

  return match === null ? undefined : match.slice(1).map(Number)
}

export const compareVersions = (left: string, right: string): number => {
  const a = parseVersion(left)
  const b = parseVersion(right)

  if (a === undefined || b === undefined) throw new Error(`not a release version: ${left} or ${right}`)

  return a.map((part, index) => part - (b[index] ?? 0)).find((difference) => difference !== 0) ?? 0
}

export const currentVersion = (packageJson: string): string => {
  const versions = new Set(Array.from(packageJson.matchAll(PI_ENTRIES), (match) => match[2]))

  if (versions.size !== 1) throw new Error(`expected one pi version in the catalog, found ${[...versions].join(", ")}`)

  return [...versions][0] ?? ""
}

export const bumpCatalog = (packageJson: string, version: string): string => {
  if (parseVersion(version) === undefined) throw new Error(`not a release version: ${version}`)

  const entries = Array.from(packageJson.matchAll(PI_ENTRIES)).length

  if (entries !== 2) throw new Error(`expected pi-coding-agent and pi-tui in the catalog, found ${entries} entries`)

  return packageJson.replace(PI_ENTRIES, (_, before: string, _old: string, after: string) => before + version + after)
}

export const bumpPinned = (packageJson: string, version: string): string => {
  if (parseVersion(version) === undefined) throw new Error(`not a release version: ${version}`)

  return packageJson.replace(
    PI_ENTRIES,
    (full, before: string, current: string, after: string) =>
      parseVersion(current) === undefined ? full : before + version + after
  )
}

export const breakingChanges = (changelog: string, from: string, to: string): ReadonlyArray<Breaking> =>
  changelog
    .split(/^## /m)
    .flatMap((section) => {
      const version = /^\[([^\]]+)\]/.exec(section)?.[1]

      if (version === undefined || parseVersion(version) === undefined) return []

      if (compareVersions(version, from) <= 0 || compareVersions(version, to) > 0) return []

      const text = /^### Breaking Changes\n([\s\S]*?)(?=^### |(?![\s\S]))/m.exec(section)?.[1]?.trim()

      return text === undefined || text === "" ? [] : [{ version, text }]
    })

export const symbols = (text: string): ReadonlyArray<string> => [
  ...new Set(
    Array.from(text.matchAll(/`([^`]+)`/g), (match) => (match[1] ?? "").replace(/\(.*\)$/, ""))
      .filter((token) => SYMBOL.test(token))
  )
]

const PackageName = Schema.Struct({ name: Schema.NonEmptyString })

const packageName = (packageJson: string): string => Schema.decodeUnknownSync(PackageName)(JSON.parse(packageJson)).name

const latestVersion = (): string =>
  execFileSync("npm", ["view", PI_PACKAGE, "version"], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] })
    .trim()

const step = (root: string, command: string, args: ReadonlyArray<string>): boolean => {
  console.error(`\nbump-pi: ${command} ${args.join(" ")}`)

  return spawnSync(command, args, { cwd: root, stdio: "inherit" }).status === 0
}

const usages = (root: string, symbol: string): ReadonlyArray<string> => {
  const result = spawnSync("git", ["grep", "-n", "-w", "-F", "-e", symbol, "--", "packages/**/*.ts"], {
    cwd: root,
    encoding: "utf8"
  })

  return result.status === 0 ? result.stdout.trim().split("\n") : []
}

const installed = (lockfile: string, name: string): boolean => lockfile.includes(`"${name}@`)

const changelogs = (root: string): ReadonlyArray<readonly [string, string]> => {
  const packages = resolve(root, "reference/pi/packages")
  const lockfile = readFileSync(resolve(root, "bun.lock"), "utf8")

  return readdirSync(packages)
    .map((directory) => resolve(packages, directory))
    .filter((directory) =>
      existsSync(resolve(directory, "package.json")) && existsSync(resolve(directory, "CHANGELOG.md"))
    )
    .map((directory) => [packageName(readFileSync(resolve(directory, "package.json"), "utf8")), directory] as const)
    .filter(([name]) => installed(lockfile, name))
    .map(([name, directory]) => [name, readFileSync(resolve(directory, "CHANGELOG.md"), "utf8")] as const)
}

const report = (root: string, from: string, to: string): void => {
  const found = changelogs(root).flatMap(([name, changelog]) =>
    breakingChanges(changelog, from, to).map((breaking) => ({ name, ...breaking }))
  )

  if (found.length === 0) {
    console.error(`\nbump-pi: no breaking changes listed between ${from} and ${to}`)

    return
  }

  for (const { name, version, text } of found) {
    console.error(`\nbump-pi: breaking changes in ${name} ${version}\n${text}`)

    for (const symbol of symbols(text)) {
      for (const usage of usages(root, symbol)) console.error(`  uses \`${symbol}\`: ${usage}`)
    }
  }
}

export const runBumpPi = (argv: ReadonlyArray<string>): number => {
  const root = fileURLToPath(new URL("..", import.meta.url))
  const packageJsonPath = resolve(root, "package.json")
  const packageJson = readFileSync(packageJsonPath, "utf8")
  const from = currentVersion(packageJson)
  const to = argv[0] ?? latestVersion()

  if (compareVersions(to, from) === 0) {
    console.error(`bump-pi: pi is already at ${to}`)

    return 0
  }

  console.error(`bump-pi: ${from} -> ${to}`)
  writeFileSync(packageJsonPath, bumpCatalog(packageJson, to))

  const packagesDir = resolve(root, "packages")

  for (const name of readdirSync(packagesDir)) {
    const manifestPath = resolve(packagesDir, name, "package.json")

    if (!existsSync(manifestPath)) continue

    const manifest = readFileSync(manifestPath, "utf8")
    const updated = bumpPinned(manifest, to)

    if (updated !== manifest) writeFileSync(manifestPath, updated)
  }

  if (!step(root, "bun", ["install"]) || !step(root, "bun", ["run", "reference:sync"])) return 1

  report(root, from, to)

  const failed = [["run", "check"], ["run", "lint"], ["run", "test"]].filter((args) => !step(root, "bun", args))

  if (failed.length > 0) {
    console.error(`\nbump-pi: failed: ${failed.map((args) => args.join(" ")).join(", ")}`)

    return 1
  }

  console.error(`\nbump-pi: pi ${to} passes check, lint and test; review the breaking changes above`)

  return 0
}

if (import.meta.main) {
  process.exit(runBumpPi(process.argv.slice(2)))
}
