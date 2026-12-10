import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Result } from "effect"
import { Job, Settings } from "eld"
import * as Check from "eld/Check"
import { Home } from "eld/Home"
import * as JobFiles from "eld/Job/JobFiles"
import { File } from "eld/Paths"
import { account } from "./Backup/account.ts"

const job = (name: string, session?: string): Job.Job =>
  Result.getOrThrow(Job.fromFile(`${name}.md`, session === undefined ? { every: 5 } : { every: 5, session }, "Go."))

describe("Check.sessions", () => {
  const settings: Settings.Settings = {
    ...Settings.empty,
    sessions: { [Job.SessionName.make("inbox")]: { extensions: [], skills: [] } }
  }

  it("names each job whose session eld.json doesn't define", () => {
    const problems = Check.sessions(settings, [job("known", "inbox"), job("fresh"), job("lost", "ghost")])

    expect(problems.map((problem) => problem.file)).toEqual(["lost.md"])
    expect(problems[0]?.message).toContain("ghost")
  })
})

describe("Check.sessionExtends", () => {
  const file = File.make("/Users/eld/.eld/eld.json")

  it("reports missing extends targets and cycles", () => {
    const broken: Settings.Settings = {
      ...Settings.empty,
      sessions: {
        [Job.SessionName.make("main")]: { extensions: [], skills: [] },
        [Job.SessionName.make("ok")]: { extends: Job.SessionName.make("main"), extensions: [], skills: [] },
        [Job.SessionName.make("orphan")]: { extends: Job.SessionName.make("ghost"), extensions: [], skills: [] },
        [Job.SessionName.make("loop")]: { extends: Job.SessionName.make("loop"), extensions: [], skills: [] }
      }
    }

    const problems = Check.sessionExtends(file, broken)

    expect(problems).toHaveLength(2)
    expect(problems[0]?.message).toContain("ghost")
    expect(problems[1]?.message).toContain("cycle")
  })
})

describe("JobFiles.readAll", () => {
  it.effect("keeps the job files it can't read, with why, beside the ones it can", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const home = yield* account()

      yield* fs.makeDirectory(home.jobs, { recursive: true })
      yield* fs.writeFileString(path.join(home.jobs, "good.md"), "---\nevery: 60\n---\nGo.\n")
      yield* fs.writeFileString(path.join(home.jobs, "bad.md"), "---\ncron: \"every night\"\n---\nGo.\n")

      const results = yield* JobFiles.readAll().pipe(Effect.provideService(Home, home))

      expect(results.flatMap((each) => Result.isSuccess(each) ? [each.success.name] : [])).toEqual(["good"])
      expect(results.flatMap((each) => Result.isFailure(each) ? [each.failure.file] : [])).toEqual(["bad.md"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
