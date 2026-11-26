import { main } from "@earendil-works/pi-coding-agent"
import { Effect, Path } from "effect"
import { Home } from "./Home.ts"
import * as Job from "./Job/Job.ts"
import * as Pi from "./Pi.ts"
import * as Settings from "./Settings/Settings.ts"
import * as SettingsFile from "./Settings/SettingsFile.ts"

export const args = (session: Settings.Resolved, sessions: string): ReadonlyArray<string> => [
  "--no-extensions",
  ...session.extensions.flatMap((each) => ["--extension", each]),
  "--no-skills",
  ...session.skills.flatMap((each) => ["--skill", each]),
  ...(session.model === undefined ? [] : ["--model", session.model]),
  ...(session.thinking === undefined ? [] : ["--thinking", session.thinking]),
  ...(session.tools === undefined ? [] : ["--tools", session.tools.join(",")]),
  "--session-dir",
  sessions,
  "--continue"
]

export const open = Effect.fn("Interactive.open")(function*() {
  const home = yield* Home
  const path = yield* Path.Path
  const settings = yield* SettingsFile.read()
  const session = Settings.under(Settings.mainSession(settings), home.root)

  yield* Effect.sync(() => process.chdir(home.cwd))
  yield* Effect.tryPromise({
    try: () => main([...args(session, path.join(home.sessions, Job.main))]),
    catch: Pi.failed("interactive")
  })
})
