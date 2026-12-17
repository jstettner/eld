import * as path from "node:path"
import { configDefaults, defineConfig, mergeConfig, type ViteUserConfig } from "vitest/config"

const shared: ViteUserConfig = {
  test: {
    exclude: ["**/node_modules/**", "**/.tsbuild/**", "**/reference/**"],
    setupFiles: [path.join(import.meta.dirname, "vitest.setup.ts")],
    include: ["test/**/*.test.ts"]
  }
}

const project = (name: string, directory: string, config: ViteUserConfig = {}): ViteUserConfig =>
  mergeConfig(shared, mergeConfig({ root: path.join(import.meta.dirname, directory), test: { name } }, config))

const config: ViteUserConfig = {
  test: {
    forceRerunTriggers: [
      ...configDefaults.forceRerunTriggers,
      "**/bun.lock",
      "**/tsconfig*.json",
      "**/vitest.setup.*",
      "**/fixtures/**",
      "**/.github/workflows/**",
      "**/.githooks/**",
      "**/.oxlintrc.json"
    ],
    projects: [
      project("@eld/sdk", "packages/sdk"),
      project("eld", "packages/eld"),
      project("@eld/apple-reminders", "packages/apple-reminders"),
      project("@eld/backup", "packages/backup"),
      project("@eld/bluebubbles", "packages/bluebubbles"),
      project("@eld/google", "packages/google"),
      project("@eld/memory", "packages/memory"),
      project("@eld/ontology", "packages/ontology"),
      project("@eld/eval", "eval"),
      project("scripts", "scripts", { test: { include: ["*.test.ts"] } }),
      project("oxlint-eld", "tools/oxlint/eld")
    ]
  }
}

if (!process.env.CI && config.test) {
  config.test.maxWorkers = 4
}

export default defineConfig(config)
