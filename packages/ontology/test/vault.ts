import { NodeServices } from "@effect/platform-node"
import { Effect, FileSystem, Path } from "effect"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import { execFileSync } from "node:child_process"

export const sh = (cwd: string, ...args: ReadonlyArray<string>) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim()

export const withVault = Effect.fn("withVault")(
  function*<A, E>(
    effect: (vault: string) => Effect.Effect<A, E, Home | NodeServices.NodeServices>
  ) {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const user = yield* fs.makeTempDirectoryScoped()
    const vault = path.join(user, "ontology")

    yield* fs.makeDirectory(path.join(vault, "people"), { recursive: true })
    yield* fs.writeFileString(path.join(vault, "people", "Ben Hollis.md"), "# Ben Hollis\n\nAccountant.\n")
    sh(vault, "init", "-q", "-b", "main")
    sh(vault, "config", "user.name", "eld")
    sh(vault, "config", "user.email", "eld@localhost")
    sh(vault, "add", "-A")
    sh(vault, "commit", "-q", "-m", "vault: start")

    const root = path.join(user, ".eld")

    const home = Home.of({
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
      cwd: Directory.make(user)
    })

    return yield* effect(vault).pipe(Effect.provideService(Home, home))
  },
  Effect.scoped,
  Effect.provide(NodeServices.layer)
)
