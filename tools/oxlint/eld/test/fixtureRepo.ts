import { Schema } from "effect"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

export const fixtureRepo = (files: Readonly<Record<string, string>>): string => {
  const root = mkdtempSync(join(tmpdir(), "eld-oxlint-"))

  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), contents)
  }

  return root
}

const repo = join(import.meta.dirname, "../../../..")

const Diagnostic = Schema.Struct({
  code: Schema.optionalKey(Schema.String),
  message: Schema.String,
  filename: Schema.String
})

export type Diagnostic = typeof Diagnostic.Type

const decodeReport = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ diagnostics: Schema.Array(Diagnostic) }))
)

export const lintRepo = (root: string): ReadonlyMap<string, ReadonlyArray<Diagnostic>> => {
  const run = spawnSync(
    join(repo, "node_modules/.bin/oxlint"),
    ["-c", join(repo, ".oxlintrc.json"), "-f", "json", root],
    { encoding: "utf8" }
  )

  const byFile = new Map<string, Array<Diagnostic>>()

  for (const diagnostic of decodeReport(run.stdout).diagnostics) {
    const path = diagnostic.filename.slice(root.length + 1)

    byFile.set(path, [...(byFile.get(path) ?? []), diagnostic])
  }

  return byFile
}
