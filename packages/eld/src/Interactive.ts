import { main } from "@earendil-works/pi-coding-agent"
import { Effect, Path } from "effect"
import { Home } from "./Home.ts"
import * as Job from "./Job/Job.ts"
import * as Pi from "./Pi.ts"
import * as Settings from "./Settings/Settings.ts"
import * as SettingsFile from "./Settings/SettingsFile.ts"

export const args = (resources: Settings.Resolved, sessions: string): ReadonlyArray<string> => [
  "--no-extensions",
  ...resources.extensions.flatMap((each) => ["--extension", each]),
  "--no-skills",
  ...resources.skills.flatMap((each) => ["--skill", each]),
  "--session-dir",
  sessions,
  "--continue"
]

export const open = Effect.fn("Interactive.open")(function*() {
  const home = yield* Home
  const path = yield* Path.Path
  const settings = yield* SettingsFile.read()
  const resources = Settings.under(Settings.mainResources(settings), home.root)

  yield* Effect.sync(() => process.chdir(home.cwd))
  yield* Effect.tryPromise({
    try: () => main([...args(resources, path.join(home.sessions, Job.main))]),
    catch: Pi.failed("interactive")
  })
})
