import { Array, Clock, DateTime, Effect, Option, Record, Schema } from "effect"
import type * as Environment from "../Environment/Environment.ts"
import * as Signal from "../Signal/Signal.ts"
import * as Time from "../Time.ts"
import * as Decision from "./Decision.ts"
import * as DecisionFiles from "./DecisionFiles.ts"

type Until = Option.Option<Time.EpochMillis>

export const choices = {
  told: {
    meaning: "you told them about it",
    disposition: (_until: Until) => Decision.Disposition.cases.Told.make({})
  },
  asked: {
    meaning: "you asked them something about it",
    disposition: (_until: Until) => Decision.Disposition.cases.Asked.make({})
  },
  held: {
    meaning:
      "it can wait: without `until`, a brief picks it up; with `until`, it stays out of briefs and wakes you again then",
    disposition: (until: Until) => Decision.Disposition.cases.Held.make({ until: Option.getOrUndefined(until) })
  },
  silent: {
    meaning: "it doesn't need them",
    disposition: (_until: Until) => Decision.Disposition.cases.Silent.make({})
  }
}

const Zoned = Schema.String.check(Schema.isPattern(/(?:Z|[+-]\d{2}:\d{2})$/)).pipe(Schema.brand("ZonedTime"))

const Call = Schema.Struct({
  subjects: Schema.NonEmptyArray(Signal.Subject),
  decision: Schema.Literals(Record.keys(choices)),
  until: Schema.optionalKey(Zoned)
})

const Issue = Schema.String.pipe(Schema.brand("DecisionIssue"))

class Refused extends Schema.TaggedError<Refused>()("DecisionRefused", { issue: Issue }) {
  override get message(): string {
    return this.issue
  }
}

const refuse = (issue: string) => new Refused({ issue: Issue.make(issue) })

const untilOf = (until: Option.Option<typeof Zoned.Type>) =>
  Option.match(until, {
    onNone: () => Effect.succeedNone,
    onSome: (text) =>
      Option.match(DateTime.make(text), {
        onNone: () => Effect.fail(refuse(`${text} isn't a time eld can read`)),
        onSome: (time) => Effect.succeedSome(Time.EpochMillis.make(DateTime.toEpochMillis(time)))
      })
  })

export const describeDecide = (): string =>
  [
    "Record what you decided about one or more subjects, such as the ones a signal named in what woke you.",
    ...Record.toEntries(choices).map(([name, { meaning }]) => `\`${name}\`: ${meaning}.`),
    "Every later run sees the last decision about a subject, so record one for each subject you handled."
  ].join("\n")

export const decide = Effect.fn("Tools.decide")(function*(run: Environment.Run, input: unknown) {
  const call = yield* Schema.decodeUnknownEffect(Call)(input).pipe(Effect.mapError((error) => refuse(error.message)))
  const until = Option.fromNullishOr(call.until)

  if (Option.isSome(until) && call.decision !== "held") return yield* refuse("`until` goes only with `held`")

  if (call.decision === "held" && Option.isNone(until)) {
    const entries = yield* DecisionFiles.all()
    const repeated = Array.findFirst(call.subjects, (subject) => Decision.repeat(entries, subject))

    if (Option.isSome(repeated)) {
      const zone = yield* DateTime.CurrentTimeZone

      return yield* refuse(Decision.repeatedMessage(repeated.value.subject, repeated.value.at, zone))
    }
  }

  const disposition = choices[call.decision].disposition(yield* untilOf(until))
  const at = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

  yield* DecisionFiles.record(
    call.subjects.map((subject) => Decision.Entry.cases.Decided.make({ subject, at, disposition, by: run }))
  )
})

export const held = Effect.fn("Tools.held")(function*() {
  const now = Time.EpochMillis.make(yield* Clock.currentTimeMillis)
  const zone = yield* DateTime.CurrentTimeZone
  const all = Decision.held(yield* DecisionFiles.all(), now)

  return all.length === 0
    ? "Nothing is held."
    : all.map((decided) => `- ${decided.subject}: ${Decision.describe(decided, zone)}`).join("\n")
})
