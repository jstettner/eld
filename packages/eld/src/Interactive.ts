import { main, parseArgs } from "@earendil-works/pi-coding-agent"
import { Config, Effect, FileSystem, Path, Result, Schema } from "effect"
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
import { extension as style } from "./Style/extension.ts"
import * as Themes from "./Style/Themes.ts"

const SessionEnv = Schema.String.pipe(Schema.brand("SessionEnv"))

class InvalidSession extends Schema.TaggedError<InvalidSession>()("InvalidSession", { value: SessionEnv }) {
  override get message(): string {
    return `ELD_SESSION "${this.value}" isn't a valid session name (use lowercase letters, digits, and dashes)`
  }
}

const BYPASS = new Set([
  "auth",
  "install",
  "remove",
  "uninstall",
  "update",
  "list",
  "config",
  "mcp",
  "--version",
  "-v",
  "--help",
  "-h",
  "--list-models",
  "--export"
])

const decodeSessionName = Schema.decodeUnknownResult(Job.SessionName)

export const shouldBypass = (callerArgs: ReadonlyArray<string>): boolean =>
  callerArgs[0] !== undefined && BYPASS.has(callerArgs[0])

export const args = (
  session: Settings.Resolved,
  sessions: string,
  themes: Directory,
  skill: Directory,
  callerArgs: ReadonlyArray<string> = []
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
  sessions,
  ...callerArgs
]

const launch = Effect.fn("Interactive.launch")(function*(
  sessionName: Job.SessionName,
  callerArgs: ReadonlyArray<string>
) {
  const fs = yield* FileSystem.FileSystem
  const home = yield* Home
  const path = yield* Path.Path
  const settings = yield* SettingsFile.read()
  const exists = yield* fs.exists(home.settings).pipe(Effect.mapError(FileError.unreadable(home.settings)))

  const resolved = sessionName === Job.main
    ? Settings.mainSession(settings)
    : Settings.resolveSession(settings, sessionName)

  const loaded = yield* Result.match(resolved, {
    onSuccess: Effect.succeed,
    onFailure: (issue) => Effect.fail(FileError.invalid(home.settings, issue))
  })

  const session = Settings.under(loaded, home.root)
  const index = yield* Skill.index()
  const parsed = parseArgs([...callerArgs])
  const restrictTools = parsed.tools !== undefined || parsed.noTools === true || parsed.noBuiltinTools === true
  const mcp: Builtins.McpMode = parsed.noMcp === true ? "disabled" : loaded.mcp === true ? "configured" : "registered"
  const run = Environment.Run.cases.Interactive.make({})
  const person = Settings.personOf(settings)

  yield* Effect.tryPromise({
    try: () =>
      main([...args(session, path.join(home.sessions, sessionName), Themes.directory, Skill.directory, callerArgs)], {
        extensionFactories: [
          style,
          environment(run, home.root, person, index, Environment.Fresh.make(!exists)),
          decisions(run, home, person),
          ...Builtins.forMode({ activateCodemode: loaded.tools === undefined && !restrictTools, mcp })
        ]
      }),
    catch: Pi.failed("interactive")
  })
})

export const open = Effect.fn("Interactive.open")(function*() {
  const home = yield* Home

  yield* Effect.sync(() => process.chdir(home.cwd))
  yield* launch(Job.main, [])
})

export const passthrough = Effect.fn("Interactive.passthrough")(function*(callerArgs: ReadonlyArray<string>) {
  if (shouldBypass(callerArgs)) {
    return yield* Effect.tryPromise({
      try: () => main([...callerArgs]),
      catch: Pi.failed("interactive")
    })
  }

  const raw = (yield* Config.String("ELD_SESSION").pipe(Config.withDefault(""), Effect.orDie)).trim()

  const sessionName = raw === ""
    ? Job.main
    : yield* Result.match(decodeSessionName(raw), {
      onSuccess: Effect.succeed,
      onFailure: () => Effect.fail(new InvalidSession({ value: SessionEnv.make(raw) }))
    })

  yield* launch(sessionName, callerArgs)
})
