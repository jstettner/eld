import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"
import { fileURLToPath } from "node:url"
import * as Declaration from "../../src/Package/Declaration.ts"
import { File } from "../../src/Paths.ts"
import * as Kind from "../../src/Signal/Kind.ts"
import * as Skill from "../../src/Skill.ts"

const repoRoot = fileURLToPath(new URL("../../../..", import.meta.url))

const packagesRoot = fileURLToPath(new URL("../../..", import.meta.url))

const DepRecord = Schema.Record(Schema.String, Schema.String)

const PackageManifest = Schema.Struct({
  name: Schema.optional(Schema.String),
  bin: Schema.optional(Schema.Union([Schema.String, DepRecord])),
  exports: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  dependencies: Schema.optional(DepRecord),
  peerDependencies: Schema.optional(DepRecord),
  optionalDependencies: Schema.optional(DepRecord),
  eld: Schema.optional(Schema.Struct({
    name: Schema.optional(Schema.String),
    signals: Schema.optional(Schema.Record(Schema.String, Schema.Struct({ guide: Schema.String })))
  }))
})

const TsconfigReferences = Schema.Struct({
  references: Schema.optional(Schema.Array(Schema.Struct({ path: Schema.String })))
})

const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(PackageManifest))

const decodeTsconfig = Schema.decodeUnknownEffect(Schema.fromJsonString(TsconfigReferences))

const listFiles = Effect.fn("Boundaries.listFiles")(function*(
  directory: string
): Effect.fn.Return<ReadonlyArray<string>, unknown, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  if (!(yield* fs.exists(directory))) return []

  const entries = yield* fs.readDirectory(directory, { recursive: true })
  const files: Array<string> = []

  for (const entry of entries) {
    const full = path.join(directory, entry)
    const info = yield* fs.stat(full)

    if (info.type === "File") files.push(full)
  }

  return files.toSorted()
})

const workspaceDepNames = (manifest: typeof PackageManifest.Type): ReadonlyArray<string> =>
  [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {})
  ].filter((name) => name === "eld" || name.startsWith("@eld/"))

const isAllowedDependency = (pkg: string, dep: string): boolean => {
  if (pkg === "sdk") return false

  if (pkg === "eld") return dep === "@eld/sdk"

  return dep === "eld" || dep === "@eld/sdk"
}

const isAllowedReference = (pkg: string, refPath: string): boolean => {
  const normalized = refPath.replace(/\/+$/, "")

  if (pkg === "sdk") return false

  if (pkg === "eld") return normalized === "../sdk"

  return normalized === "../sdk" || normalized === "../eld"
}

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

describe("workspace package boundaries", () => {
  it.live("enforces the package.json dependency and tsconfig project reference DAG", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dirs = (yield* fs.readDirectory(packagesRoot)).toSorted()
      const violations: Array<string> = []

      for (const dir of dirs) {
        const pkgFile = path.join(packagesRoot, dir, "package.json")

        if (!(yield* fs.exists(pkgFile))) continue

        const manifest = yield* decodeManifest(yield* fs.readFileString(pkgFile))

        for (const dep of workspaceDepNames(manifest)) {
          if (!isAllowedDependency(dir, dep)) violations.push(`packages/${dir}/package.json depends on ${dep}`)
        }

        const tsconfigFile = path.join(packagesRoot, dir, "tsconfig.json")

        if (!(yield* fs.exists(tsconfigFile))) continue

        const tsconfig = yield* decodeTsconfig(yield* fs.readFileString(tsconfigFile))

        for (const ref of tsconfig.references ?? []) {
          if (!isAllowedReference(dir, ref.path)) {
            violations.push(`packages/${dir}/tsconfig.json references ${ref.path}`)
          }
        }
      }

      expect(violations).toEqual([])
    }).pipe(Effect.provide(NodeServices.layer)))

  it.live("keeps emitted signal kinds, package.json eld.signals, and signals/*.md guides in 3-way sync", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dirs = (yield* fs.readDirectory(packagesRoot)).toSorted()

      const packagePaths = [
        Skill.directory,
        ...dirs.map((dir) => path.join(packagesRoot, dir, "package.json"))
      ]

      const guides = yield* Declaration.guides(packagePaths)
      const declaredKinds = new Set(guides.map((guide) => guide.kind))
      const declaredFiles = new Set(guides.map((guide) => guide.file))
      const violations: Array<string> = []

      for (const guide of guides) {
        if (!(yield* fs.exists(guide.file))) {
          violations.push(`declared guide missing on disk: ${guide.kind} -> ${guide.file}`)
        }
      }

      const literalKind = /\bKind\.make\(\s*["']([a-z0-9-]+\/[a-z0-9-]+)["']\s*\)/g

      for (const dir of dirs) {
        const pkgFile = path.join(packagesRoot, dir, "package.json")

        if (!(yield* fs.exists(pkgFile))) continue

        const manifest = yield* decodeManifest(yield* fs.readFileString(pkgFile))
        const shortName = manifest.eld?.name ?? (manifest.name?.split("/").at(-1)?.toLowerCase() ?? dir)
        const signalsDir = path.join(packagesRoot, dir, "signals")

        for (const file of yield* listFiles(signalsDir)) {
          if (!file.endsWith(".md")) continue

          if (!declaredFiles.has(File.make(file))) {
            violations.push(`undeclared signal guide: ${path.relative(repoRoot, file)}`)
          }
        }

        for (const file of yield* listFiles(path.join(packagesRoot, dir, "src"))) {
          if (!file.endsWith(".ts")) continue

          const text = yield* fs.readFileString(file)

          for (const match of text.matchAll(literalKind)) {
            const emitted = match[1]

            if (emitted === undefined) continue

            const namespace = emitted.split("/")[0]

            if (namespace !== shortName) {
              violations.push(`${path.relative(repoRoot, file)} emits foreign signal kind ${emitted}`)
            }

            if (!declaredKinds.has(Kind.Kind.make(emitted))) {
              violations.push(`${path.relative(repoRoot, file)} emits undeclared signal kind ${emitted}`)
            }
          }
        }
      }

      expect(violations).toEqual([])
    }).pipe(Effect.provide(NodeServices.layer)))

  it.live("keeps extension runtime code and signal guides independent and core provider-agnostic", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dirs = (yield* fs.readDirectory(packagesRoot)).toSorted()
      const extensions = dirs.filter((dir) => dir !== "sdk" && dir !== "eld")
      const providerExtensions: Array<string> = []

      for (const ext of extensions) {
        const manifest = yield* decodeManifest(yield* fs.readFileString(path.join(packagesRoot, ext, "package.json")))

        const hasSensorOrCli = manifest.bin !== undefined
          || manifest.eld?.signals !== undefined
          || (manifest.exports !== undefined && "./eld" in manifest.exports)

        if (hasSensorOrCli) providerExtensions.push(ext)
      }

      const violations: Array<string> = []

      for (const file of yield* listFiles(path.join(packagesRoot, "eld", "src"))) {
        const text = yield* fs.readFileString(file)

        for (const ext of extensions) {
          if (new RegExp(`(@eld/|eld-)${escapeRegex(ext)}\\b`, "i").test(text)) {
            violations.push(`${path.relative(repoRoot, file)} references extension ${ext}`)
          }
        }

        for (const provider of providerExtensions) {
          if (new RegExp(`\\b${escapeRegex(provider)}\\b`, "i").test(text)) {
            violations.push(`${path.relative(repoRoot, file)} names provider ${provider}`)
          }
        }
      }

      for (const ext of extensions) {
        const siblings = extensions.filter((other) => other !== ext)

        const files = [
          ...(yield* listFiles(path.join(packagesRoot, ext, "src"))),
          ...(yield* listFiles(path.join(packagesRoot, ext, "signals")))
        ]

        for (const file of files) {
          const text = yield* fs.readFileString(file)

          for (const sibling of siblings) {
            if (new RegExp(`(@eld/|eld-)${escapeRegex(sibling)}\\b`, "i").test(text)) {
              violations.push(`${path.relative(repoRoot, file)} references sibling extension ${sibling}`)
            }
          }

          if (ext !== "ontology" && /(~\/ontology|\bontology\/tasks\b)/.test(text)) {
            violations.push(`${path.relative(repoRoot, file)} couples to ontology vault paths`)
          }
        }
      }

      expect(violations).toEqual([])
    }).pipe(Effect.provide(NodeServices.layer)))

  it.live("keeps shipped docs, skills, signals, and source free of personal /Users/<name> paths", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dirs = (yield* fs.readDirectory(packagesRoot)).toSorted()
      const targets: Array<string> = [path.join(repoRoot, "README.md")]

      for (const dir of dirs) {
        const root = path.join(packagesRoot, dir)

        for (const sub of ["src", "skills", "signals"]) {
          targets.push(...(yield* listFiles(path.join(root, sub))))
        }

        for (const single of ["README.md", "package.json"]) {
          const candidate = path.join(root, single)

          if (yield* fs.exists(candidate)) targets.push(candidate)
        }
      }

      const violations: Array<string> = []
      const homePath = /\/Users\/([A-Za-z0-9._-]+)/g

      for (const file of targets) {
        const text = yield* fs.readFileString(file)

        for (const match of text.matchAll(homePath)) {
          const account = match[1]

          if (account !== undefined && account !== "eld") {
            violations.push(`${path.relative(repoRoot, file)} contains /Users/${account}`)
          }
        }
      }

      expect(violations).toEqual([])
    }).pipe(Effect.provide(NodeServices.layer)))
})
