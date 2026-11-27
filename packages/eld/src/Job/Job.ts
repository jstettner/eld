import { Option, Result, Schema } from "effect"
import * as FileError from "../FileError.ts"
import { Directory } from "../Paths.ts"
import * as Kind from "../Signal/Kind.ts"
import * as Time from "../Time.ts"
import * as Trigger from "./Trigger.ts"

const SLUG = /^[a-z0-9][a-z0-9-]*$/

export const Name = Schema.String.check(Schema.isPattern(SLUG)).pipe(Schema.brand("JobName"))

export type Name = typeof Name.Type

export const SessionName = Schema.String.check(Schema.isPattern(SLUG)).pipe(Schema.brand("SessionName"))

export type SessionName = typeof SessionName.Type

export const main = SessionName.make("main")

export const Prompt = Schema.NonEmptyString.pipe(Schema.brand("Prompt"))

export type Prompt = typeof Prompt.Type

const Fresh = Schema.Boolean.pipe(Schema.brand("FreshRuns"))

export const Job = Schema.Struct({
  name: Name,
  trigger: Trigger.Trigger,
  session: Schema.optional(SessionName),
  fresh: Schema.optional(Fresh),
  cwd: Schema.optional(Directory),
  prompt: Prompt
}).annotate({ identifier: "Job" })

export type Job = typeof Job.Type

const Frontmatter = Schema.Struct({
  cron: Schema.optional(Trigger.Expression),
  zone: Schema.optional(Trigger.Zone),
  every: Schema.optional(Time.Minutes),
  on: Schema.optional(Schema.NonEmptyArray(Kind.Kind)),
  session: Schema.optional(SessionName),
  fresh: Schema.optional(Fresh),
  cwd: Schema.optional(Directory)
})

type Frontmatter = typeof Frontmatter.Type

const decodeFrontmatter = Schema.decodeUnknownResult(Frontmatter, { onExcessProperty: "error" })

const decodeName = Schema.decodeUnknownResult(Name)

const decodePrompt = Schema.decodeUnknownResult(Prompt)

const triggerOf = ({ cron, zone, every, on }: Frontmatter): Result.Result<Trigger.Trigger, string> => {
  if (cron !== undefined && every === undefined && on === undefined) {
    return Result.succeed(Trigger.Trigger.cases.Cron.make({ expression: cron, zone }))
  }

  if (every !== undefined && cron === undefined && zone === undefined && on === undefined) {
    return Result.succeed(Trigger.Trigger.cases.Every.make({ minutes: every }))
  }

  if (on !== undefined && cron === undefined && every === undefined && zone === undefined) {
    return Result.succeed(Trigger.Trigger.cases.Signals.make({ kinds: on }))
  }

  return Result.fail("give one of `cron` (with an optional `zone`), `every` or `on`")
}

export const fromFile = (
  file: string,
  frontmatter: unknown,
  body: string
): Result.Result<Job, FileError.FileError> => {
  const fail = (issue: string) => Result.fail(FileError.invalid(file, issue))
  const name = decodeName(file.replace(/\.md$/, ""))

  if (Result.isFailure(name)) return fail("its name must be lowercase letters, digits and dashes")

  const fields = decodeFrontmatter(frontmatter)

  if (Result.isFailure(fields)) return fail(fields.failure.message)

  if (fields.success.session === main) {
    return fail("`main` is the session you open with `eld`; give the job a session of its own")
  }

  if (fields.success.fresh === true && fields.success.session === undefined) {
    return fail("`fresh` keeps a session's setup but starts a new conversation each run; give it a `session`")
  }

  const trigger = triggerOf(fields.success)

  if (Result.isFailure(trigger)) return fail(trigger.failure)

  const prompt = decodePrompt(body.trim())

  if (Result.isFailure(prompt)) return fail("its body, the prompt, is empty")

  return Result.succeed({
    name: name.success,
    trigger: trigger.success,
    session: fields.success.session,
    fresh: fields.success.fresh,
    cwd: fields.success.cwd,
    prompt: prompt.success
  })
}

export const continued = (job: Job): Option.Option<SessionName> =>
  job.fresh === true ? Option.none() : Option.fromNullishOr(job.session)

export const sessionKey = (job: Job): string => job.session === undefined ? `job/${job.name}` : `session/${job.session}`
