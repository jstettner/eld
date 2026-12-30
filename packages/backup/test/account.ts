import { Effect, FileSystem, Option, Path } from "effect"
import type { Settings } from "eld"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import type * as Config from "../src/Config.ts"

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))

export const git = (cwd: string, ...args: Array<string>) =>
  execFileSync("git", ["-C", cwd, "-c", "user.name=test", "-c", "user.email=test@example.com", ...args], {
    encoding: "utf8"
  }).trim()

export const account = Effect.fn(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const cwd = yield* fs.makeTempDirectoryScoped()
  const root = path.join(cwd, ".eld")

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
    cwd: Directory.make(cwd)
  })
})

export const settled = Effect.fn(
  function*(home: Home["Service"], backup: Option.Option<typeof Config.Config.Encoded> = Option.none()) {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const agent = path.join(home.cwd, ".pi", "agent")
    const notes = path.join(home.cwd, "notes")

    yield* fs.makeDirectory(home.jobs, { recursive: true })
    yield* fs.makeDirectory(path.join(home.sessions, "notes"), { recursive: true })
    yield* fs.makeDirectory(path.join(home.runs, "brief"), { recursive: true })
    yield* fs.makeDirectory(agent, { recursive: true })
    yield* fs.makeDirectory(notes)

    const settings: typeof Settings.Settings.Encoded = {
      sessions: { notes: { skills: [fixture("backup-package/skills/notes")] } },
      packages: {
        secret: {
          module: fixture("SecretExtension.ts"),
          config: { password: "hunter2", people: [], home: "+15551234567" }
        },
        ...Option.match(backup, {
          onNone: () => ({}),
          onSome: (config) => ({ backup: { config } })
        })
      }
    }

    yield* fs.writeFileString(home.settings, JSON.stringify(settings))
    yield* fs.writeFileString(path.join(home.jobs, "brief.md"), "---\nevery: 60\n---\nGo.\n")
    yield* fs.writeFileString(path.join(home.sessions, "notes", "chat.jsonl"), "{}\n")
    yield* fs.writeFileString(path.join(home.runs, "brief", "run.jsonl"), "{}\n")
    yield* fs.writeFileString(path.join(home.root, "eld.log"), "log\n")
    yield* fs.writeFileString(path.join(agent, "APPEND_SYSTEM.md"), "You are eld.\n")
    yield* fs.writeFileString(path.join(agent, "auth.json"), "{\"token\":\"secret\"}\n")
    yield* fs.writeFileString(path.join(notes, "kept.md"), "committed\n")

    git(notes, "init", "-q", "-b", "main")
    git(notes, "add", ".")
    git(notes, "commit", "-q", "-m", "first note")

    yield* fs.writeFileString(path.join(notes, "draft.md"), "not committed yet\n")

    return Directory.make(agent)
  }
)

export const exists = Effect.fn(function*(file: string) {
  const fs = yield* FileSystem.FileSystem

  return yield* fs.exists(file)
})
