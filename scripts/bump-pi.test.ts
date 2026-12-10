import { describe, expect, it } from "@effect/vitest"
import { breakingChanges, bumpCatalog, bumpPinned, compareVersions, currentVersion, symbols } from "./bump-pi.ts"

const packageJson = `{
  "catalog": {
    "effect": "4.1.5",
    "@earendil-works/pi-coding-agent": "1.7.0",
    "@earendil-works/pi-tui": "1.7.0"
  }
}
`

const changelog = `# Changelog

## [Unreleased]

### Breaking Changes

- \`unreleased()\` changed

## [1.9.0] - 2026-12-10

### Breaking Changes

- \`SessionManager.open(path)\` moved and \`openrouter-images\` renamed; see \`/new\`

### Fixed

- something

## [1.8.0] - 2026-12-03

### Added

- \`appendUsage()\`

## [1.7.0] - 2026-11-27

### Breaking Changes

- \`old()\` removed
`

describe("bump-pi", () => {
  it("orders versions numerically", () => {
    expect(compareVersions("1.10.0", "1.9.3")).toBeGreaterThan(0)
    expect(compareVersions("1.8.0", "1.8.0")).toBe(0)
    expect(compareVersions("1.7.9", "2.0.0")).toBeLessThan(0)
  })

  it("reads and bumps both pi entries", () => {
    expect(currentVersion(packageJson)).toBe("1.7.0")

    const bumped = bumpCatalog(packageJson, "1.9.0")

    expect(currentVersion(bumped)).toBe("1.9.0")
    expect(bumped).toContain(`"effect": "4.1.5"`)
  })

  it("bumps pinned pi versions in workspace manifests while leaving ranges and catalog entries alone", () => {
    const manifest = `{
  "peerDependencies": {
    "@earendil-works/pi-coding-agent": ">=1.0.0"
  },
  "dependencies": {
    "@earendil-works/pi-tui": "catalog:"
  },
  "devDependencies": {
    "@earendil-works/pi-coding-agent": "1.8.0"
  }
}
`

    const bumped = bumpPinned(manifest, "1.9.0")

    expect(bumped).toContain(`"@earendil-works/pi-coding-agent": ">=1.0.0"`)
    expect(bumped).toContain(`"@earendil-works/pi-tui": "catalog:"`)
    expect(bumped).toContain(`"@earendil-works/pi-coding-agent": "1.9.0"`)
  })

  it("rejects a version that isn't a release", () => {
    expect(() => bumpCatalog(packageJson, "latest")).toThrow("not a release version")
  })

  it("rejects a catalog whose pi entries disagree", () => {
    expect(() => currentVersion(packageJson.replace(`pi-tui": "1.7.0`, `pi-tui": "1.6.0`))).toThrow(
      "expected one pi version"
    )
  })

  it("collects breaking changes after the current version up to the target", () => {
    expect(breakingChanges(changelog, "1.7.0", "1.9.0")).toEqual([{
      version: "1.9.0",
      text: "- `SessionManager.open(path)` moved and `openrouter-images` renamed; see `/new`"
    }])
    expect(breakingChanges(changelog, "1.7.0", "1.8.0")).toEqual([])
  })

  it("finds the API names a breaking change mentions, not plain words", () => {
    expect(symbols("- `SessionManager.open(path)` moved and `openrouter-images` renamed; see `/new` and `close`"))
      .toEqual([
        "SessionManager.open",
        "openrouter-images"
      ])
  })
})
