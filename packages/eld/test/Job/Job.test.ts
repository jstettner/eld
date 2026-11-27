import { describe, expect, it } from "@effect/vitest"
import { Option, Result, Schema } from "effect"
import { Job, Time, Trigger } from "eld"
import * as FileError from "eld/FileError"
import * as Kind from "eld/Signal/Kind"

const issue = (result: Result.Result<Job.Job, FileError.FileError>): string =>
  Result.match(result, {
    onSuccess: () => "",
    onFailure: ({ reason }) => Schema.is(FileError.Invalid)(reason) ? reason.issue : ""
  })

describe("Job.fromFile", () => {
  it("reads a cron job that continues a session", () => {
    const job = Result.getOrThrow(
      Job.fromFile("dream.md", { cron: "0 3 * * *", zone: "America/New_York", session: "dream" }, "\nConsolidate.\n")
    )

    expect(job).toMatchObject({ name: "dream", session: "dream", prompt: "Consolidate." })
    expect(job.trigger).toEqual(
      Trigger.Trigger.cases.Cron.make({
        expression: Trigger.Expression.make("0 3 * * *"),
        zone: Trigger.Zone.make("America/New_York")
      })
    )
  })

  it("reads an interval job with a fresh session each run", () => {
    const job = Result.getOrThrow(Job.fromFile("check-in.md", { every: 5 }, "Check in."))

    expect(job.trigger).toEqual(Trigger.Trigger.cases.Every.make({ minutes: Time.Minutes.make(5) }))
    expect(job.session).toBeUndefined()
  })

  it.each([
    ["both triggers", { cron: "0 3 * * *", every: 5 }],
    ["neither trigger", {}],
    ["a zone without a cron", { every: 5, zone: "America/New_York" }]
  ])("refuses %s", (_, frontmatter) => {
    expect(issue(Job.fromFile("job.md", frontmatter, "Go."))).toContain("`cron`")
  })

  it("reads a job that wakes on signals", () => {
    const job = Result.getOrThrow(Job.fromFile("proactive.md", { on: ["ontology/remind", "mail/arrived"] }, "Decide."))

    expect(job.trigger).toEqual(Trigger.Trigger.cases.Signals.make({
      kinds: [Kind.Kind.make("ontology/remind"), Kind.Kind.make("mail/arrived")]
    }))
  })

  it.each([
    ["signals and a cron", { on: ["ontology/remind"], cron: "0 3 * * *" }],
    ["signals and an interval", { on: ["ontology/remind"], every: 5 }],
    ["signals and a zone", { on: ["ontology/remind"], zone: "America/New_York" }]
  ])("refuses %s together", (_, frontmatter) => {
    expect(issue(Job.fromFile("job.md", frontmatter, "Go."))).toContain("`on`")
  })

  it.each([
    ["a kind without its package", { on: ["remind"] }],
    ["no signals at all", { on: [] }]
  ])("refuses %s", (_, frontmatter) => {
    expect(Result.isFailure(Job.fromFile("job.md", frontmatter, "Go."))).toBe(true)
  })

  it("refuses a field it doesn't know, so a typo isn't silently ignored", () => {
    expect(Result.isFailure(Job.fromFile("job.md", { every: 5, sesion: "dream" }, "Go."))).toBe(true)
  })

  it("refuses a name that isn't a slug", () => {
    expect(Result.isFailure(Job.fromFile("Dream Job.md", { every: 5 }, "Go."))).toBe(true)
  })

  it("refuses a working directory that isn't absolute", () => {
    expect(Result.isFailure(Job.fromFile("job.md", { every: 5, cwd: "notes" }, "Go."))).toBe(true)
    expect(Result.isSuccess(Job.fromFile("job.md", { every: 5, cwd: "/Users/hermes/notes" }, "Go."))).toBe(true)
  })

  it("refuses the main session, which is yours to open with `eld`", () => {
    expect(issue(Job.fromFile("job.md", { every: 5, session: "main" }, "Go."))).toContain("`main`")
  })

  it("refuses an empty prompt", () => {
    expect(Result.isFailure(Job.fromFile("job.md", { every: 5 }, "  \n"))).toBe(true)
  })
})

describe("Job.continued", () => {
  it("continues its session's conversation unless the job asks for a fresh one each run", () => {
    const continuing = Result.getOrThrow(Job.fromFile("a.md", { every: 5, session: "inbox" }, "A."))
    const fresh = Result.getOrThrow(Job.fromFile("b.md", { every: 5, session: "inbox", fresh: true }, "B."))
    const alone = Result.getOrThrow(Job.fromFile("c.md", { every: 5 }, "C."))

    expect(Job.continued(continuing)).toEqual(Option.some("inbox"))
    expect(Job.continued(fresh)).toEqual(Option.none())
    expect(Job.continued(alone)).toEqual(Option.none())
  })

  it("refuses fresh without a session, since a job with no session is already fresh", () => {
    expect(issue(Job.fromFile("job.md", { every: 5, fresh: true }, "Go."))).toContain("`session`")
  })

  it("keeps a fresh job in its session's turn, so it doesn't run beside the session's other jobs", () => {
    const fresh = Result.getOrThrow(Job.fromFile("b.md", { every: 5, session: "inbox", fresh: true }, "B."))
    const other = Result.getOrThrow(Job.fromFile("a.md", { every: 5, session: "inbox" }, "A."))

    expect(Job.sessionKey(fresh)).toBe(Job.sessionKey(other))
  })
})

describe("Job.sessionKey", () => {
  it("shares a key between jobs that continue the same session", () => {
    const a = Result.getOrThrow(Job.fromFile("a.md", { every: 5, session: "inbox" }, "A."))
    const b = Result.getOrThrow(Job.fromFile("b.md", { every: 9, session: "inbox" }, "B."))

    expect(Job.sessionKey(a)).toBe(Job.sessionKey(b))
  })

  it("never confuses a job's own runs with a session of the same name", () => {
    const own = Result.getOrThrow(Job.fromFile("inbox.md", { every: 5 }, "A."))
    const shared = Result.getOrThrow(Job.fromFile("other.md", { every: 5, session: "inbox" }, "B."))

    expect(Job.sessionKey(own)).not.toBe(Job.sessionKey(shared))
  })
})
