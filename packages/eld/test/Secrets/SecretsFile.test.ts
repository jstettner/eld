import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Option, Path, Redacted } from "effect"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import * as Secrets from "eld/Secrets/Secrets"
import * as SecretsFile from "eld/Secrets/SecretsFile"
import * as SettingsFile from "eld/Settings/SettingsFile"

const homeIn = Effect.fn(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* fs.makeTempDirectoryScoped()

  return Home.of({
    root: Directory.make(root),
    settings: File.make(path.join(root, "eld.json")),
    secrets: File.make(path.join(root, "secrets.json")),
    jobs: Directory.make(path.join(root, "jobs")),
    state: File.make(path.join(root, "state.json")),
    signals: Directory.make(path.join(root, "signals")),
    calibration: Directory.make(path.join(root, "calibration")),
    sessions: Directory.make(path.join(root, "sessions")),
    runs: Directory.make(path.join(root, "runs")),
    socket: File.make(path.join(root, "eld.sock")),
    cwd: Directory.make(root)
  })
})

const token = Secrets.Name.make("backup-token")

describe("SecretsFile", () => {
  it.effect("saves a secret only its account can read, and lists names, never values", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const home = yield* homeIn()

      yield* SecretsFile.set(token, Redacted.make("github_pat_123")).pipe(Effect.provideService(Home, home))

      const names = yield* SecretsFile.names.pipe(Effect.provideService(Home, home))

      expect(names).toEqual(["backup-token"])
      expect(JSON.stringify(names)).not.toContain("github_pat_123")
      expect(((yield* fs.stat(home.secrets)).mode & 0o777).toString(8)).toBe("600")

      yield* SecretsFile.remove(token).pipe(Effect.provideService(Home, home))

      expect(yield* SecretsFile.names.pipe(Effect.provideService(Home, home))).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})

describe("SettingsFile.read with secrets", () => {
  it.effect("fills eld.json's references from secrets.json", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const home = yield* homeIn()

      yield* fs.writeFileString(
        home.settings,
        JSON.stringify({ backup: { to: "https://example.com/backup.git", token: { secret: "backup-token" } } })
      )
      yield* SecretsFile.set(token, Redacted.make("github_pat_123")).pipe(Effect.provideService(Home, home))

      const settings = yield* SettingsFile.read().pipe(Effect.provideService(Home, home))

      expect(Option.map(Option.fromNullishOr(settings.backup?.token), Redacted.value)).toEqual(
        Option.some("github_pat_123")
      )
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("names a missing secret without showing any saved value", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const home = yield* homeIn()

      yield* fs.writeFileString(
        home.settings,
        JSON.stringify({ backup: { to: "https://example.com/backup.git", token: { secret: "not-saved" } } })
      )
      yield* SecretsFile.set(token, Redacted.make("github_pat_123")).pipe(Effect.provideService(Home, home))

      const error = yield* SettingsFile.read().pipe(Effect.provideService(Home, home), Effect.flip)

      expect(error.message).toContain("not-saved")
      expect(error.message).not.toContain("github_pat_123")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("reports an eld.json that doesn't decode without quoting the secret in it", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const home = yield* homeIn()

      yield* fs.writeFileString(home.settings, JSON.stringify({ person: { zone: { secret: "backup-token" } } }))
      yield* SecretsFile.set(token, Redacted.make("Not/A_Zone_github_pat_123")).pipe(Effect.provideService(Home, home))

      const error = yield* SettingsFile.read().pipe(Effect.provideService(Home, home), Effect.flip)

      expect(error.message).toContain("eld.json")
      expect(error.message).not.toContain("github_pat_123")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
