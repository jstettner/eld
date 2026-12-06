import { Config, Context, Effect, Layer, Path } from "effect"
import { homedir } from "node:os"
import { Directory, File } from "./Paths.ts"

export class Home extends Context.Service<Home, {
  readonly root: Directory
  readonly settings: File
  readonly secrets: File
  readonly jobs: Directory
  readonly state: File
  readonly signals: Directory
  readonly calibration: Directory
  readonly sessions: Directory
  readonly runs: Directory
  readonly socket: File
  readonly cwd: Directory
}>()("eld/Home") {
  static readonly layer = Layer.effect(
    Home,
    Effect.gen(function*() {
      const path = yield* Path.Path
      const root = yield* Config.String("ELD_HOME").pipe(Config.withDefault(path.join(homedir(), ".eld")))
      const under = (name: string) => path.resolve(root, name)

      return Home.of({
        root: Directory.make(path.resolve(root)),
        settings: File.make(under("eld.json")),
        secrets: File.make(under("secrets.json")),
        jobs: Directory.make(under("jobs")),
        state: File.make(under("state.json")),
        signals: Directory.make(under("signals")),
        calibration: Directory.make(under("calibration")),
        sessions: Directory.make(under("sessions")),
        runs: Directory.make(under("runs")),
        socket: File.make(under("eld.sock")),
        cwd: Directory.make(homedir())
      })
    })
  )
}
