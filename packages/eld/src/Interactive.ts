import { main } from "@earendil-works/pi-coding-agent"
import { Effect, FileSystem, Path, Result } from "effect"
import * as Builtins from "./Builtins.ts"
import { extension as decisions } from "./Decision/extension.ts"
import * as Environment from "./Environment/Environment.ts"
import { extension as environment } from "./Environment/extension.ts"
import * as FileError from "./FileError.ts"
import { Home } from "./Home.ts"
import * as Job from "./Job/Job.ts"
import type { Directory } from "./Paths.ts"
import * as Pi from "./Pi.ts"
import * as Settings from "./Settings/Settings.ts"
import * as SettingsFile from "./Settings/SettingsFile.ts"
import * as Skill from "./Skill.ts"
import { extension } from "./Style/extension.ts"
import * as Themes from "./Style/Themes.ts"

export const args = (
  session: Settings.Resolved,
  sessions: string,
  themes: Directory,
  skill: Directory
): ReadonlyArray<string> => [
  "--no-extensions",
  ...session.extensions.flatMap((each) => ["--extension", each]),
  "--no-skills",
  ...[skill, ...session.skills].flatMap((each) => ["--skill", each]),
  ...(session.model === undefined ? [] : ["--model", session.model]),
  ...(session.thinking === undefined ? [] : ["--thinking", session.thinking]),
  ...(session.tools === undefined ? [] : ["--tools", session.tools.join(",")]),
  "--theme",
  themes,
  "--use-theme",
  Themes.choice,
  "--session-dir",
  sessions
]

export const open = Effect.fn("Interactive.open")(function*() {
  const fs = yield* FileSystem.FileSystem
  const home = yield* Home
  const path = yield* Path.Path
  const settings = yield* SettingsFile.read()
  const exists = yield* fs.exists(home.settings).pipe(Effect.mapError(FileError.unreadable(home.settings)))

  const mainSession = yield* Result.match(Settings.mainSession(settings), {
    onSuccess: Effect.succeed,
    onFailure: (issue) => Effect.fail(FileError.invalid(home.settings, issue))
  })

  const session = Settings.under(mainSession, home.root)
  const index = yield* Skill.index()

  yield* Effect.sync(() => process.chdir(home.cwd))
  yield* Effect.tryPromise({
    try: () =>
      main([...args(session, path.join(home.sessions, Job.main), Themes.directory, Skill.directory)], {
        extensionFactories: [
          extension,
          environment(
            Environment.Run.cases.Interactive.make({}),
            home.root,
            Settings.personOf(settings),
            index,
            Environment.Fresh.make(!exists)
          ),
          decisions(Environment.Run.cases.Interactive.make({}), home, Settings.personOf(settings)),
          ...Builtins.extensions(mainSession)
        ]
      }),
    catch: Pi.failed("interactive")
  })
})
