import { Array, Option, Record, Schema } from "effect"

export const Pattern = Schema.String.pipe(Schema.brand("EvalPattern"))

export type Pattern = typeof Pattern.Type

const Why = Schema.String.pipe(Schema.brand("EvalWhy"))

const RelativePath = Schema.String.pipe(Schema.brand("VaultPath"))

const Content = Schema.String.pipe(Schema.brand("VaultContent"))

export const Check = Schema.TaggedUnion({
  Exists: { path: Pattern, why: Why },
  Missing: { path: Pattern, why: Why },
  Contains: { path: Pattern, text: Pattern, why: Why },
  Same: { path: RelativePath, why: Why },
  Unchanged: { why: Why }
}).annotate({ identifier: "EvalCheck" })

export type Check = typeof Check.Type

export const Scenario = Schema.Struct({
  name: Schema.String.pipe(Schema.brand("EvalName")),
  says: Schema.String.pipe(Schema.brand("EvalMessage")),
  adds: Schema.Record(RelativePath, Content),
  checks: Schema.Array(Check)
}).annotate({ identifier: "EvalScenario" })

export type Scenario = typeof Scenario.Type

export const Snapshot = Schema.Record(RelativePath, Content).annotate({ identifier: "VaultSnapshot" })

export type Snapshot = typeof Snapshot.Type

export const Verdict = Schema.TaggedUnion({
  Passed: { why: Why },
  Failed: { why: Why }
}).annotate({ identifier: "EvalVerdict" })

export type Verdict = typeof Verdict.Type

const matching = (snapshot: Snapshot, pattern: Pattern): ReadonlyArray<typeof RelativePath.Type> =>
  Record.keys(snapshot).filter((path) => new RegExp(pattern, "i").test(path))

export const judge = (before: Snapshot, after: Snapshot, check: Check): Verdict => {
  const verdict = (passed: boolean, why: typeof Why.Type) =>
    passed ? Verdict.cases.Passed.make({ why }) : Verdict.cases.Failed.make({ why })

  return Check.match(check, {
    Exists: ({ path, why }) => verdict(matching(after, path).length > 0, why),
    Missing: ({ path, why }) => verdict(matching(after, path).length === 0, why),
    Contains: ({ path, text, why }) =>
      verdict(
        matching(after, path).some((each) =>
          new RegExp(text, "im").test(Option.getOrElse(Record.get(after, each), () => ""))
        ),
        why
      ),
    Same: ({ path, why }) =>
      verdict(
        Record.get(before, path).pipe(Option.getOrUndefined) === Record.get(after, path).pipe(Option.getOrUndefined),
        why
      ),
    Unchanged: ({ why }) =>
      verdict(
        Record.keys(before).length === Record.keys(after).length
          && Record.keys(after).every((path) =>
            Option.getOrUndefined(Record.get(before, path)) === Option.getOrUndefined(Record.get(after, path))
          ),
        why
      )
  })
}

const scenario = (
  name: string,
  says: string,
  checks: ReadonlyArray<Check>,
  adds: Readonly<Record<string, string>> = {}
): Scenario =>
  Schema.decodeSync(Scenario)({ name, says, adds, checks: checks.map((each) => Schema.encodeSync(Check)(each)) })

const exists = (path: string, why: string) => Check.cases.Exists.make({ path: Pattern.make(path), why: Why.make(why) })

const missing = (path: string, why: string) =>
  Check.cases.Missing.make({ path: Pattern.make(path), why: Why.make(why) })

const contains = (path: string, text: string, why: string) =>
  Check.cases.Contains.make({ path: Pattern.make(path), text: Pattern.make(text), why: Why.make(why) })

const same = (path: string, why: string) => Check.cases.Same.make({ path: RelativePath.make(path), why: Why.make(why) })

const unchanged = (why: string) => Check.cases.Unchanged.make({ why: Why.make(why) })

const thanksgiving = `---
created: 2026-11-20 18:00
aliases: []
---
Tags: [[family]]
Attendees: [[Maya Chen]]

# Thanksgiving 2026

Family Thanksgiving at Jack's parents' house, Thursday, November 26, 2026.
`

export const scenarios: ReadonlyArray<Scenario> = [
  scenario("an occasion, not a person's trip", "maya's coming down for thanksgiving, she gets in wednesday night", [
    exists("^events/.*thanksgiving.*\\.md$", "creates the occasion: an event named for Thanksgiving"),
    contains("^events/.*thanksgiving.*\\.md$", "\\[\\[Maya Chen\\]\\]", "links Maya on the Thanksgiving note"),
    missing("^(events|topics|meetings)/.*maya.*\\.md$", "no note named for Maya's trip"),
    missing("^people/(?!Maya Chen\\.md$).*maya", "no second note for Maya")
  ]),
  scenario("a detail onto the existing occasion", "maya lands at 9:40pm wednesday, can you note that", [
    contains("^events/Thanksgiving 2026\\.md$", "9:40", "puts the arrival on the existing Thanksgiving note"),
    missing("^events/(?!Thanksgiving 2026\\.md$|Daniel's wedding October 2026\\.md$)", "no new event note"),
    missing("^(topics|meetings|tasks)/.*(maya|flight|arriv)", "no note for the flight or the arrival")
  ], { "events/Thanksgiving 2026.md": thanksgiving }),
  scenario(
    "logistics live under what they serve",
    "booked the ace hotel in palm springs for daniel's wedding, oct 9 to 11",
    [
      contains("^events/Daniel's wedding October 2026\\.md$", "ace", "puts the hotel on the wedding note"),
      missing("^(events|topics|tasks|companies)/.*(ace|hotel|booking)", "no note for the hotel or the booking")
    ]
  ),
  scenario("a concert, named and dated", "got two tickets to see deftones at msg on march 14", [
    exists("^events/.*deftones.*(march|mar).*2027.*\\.md$", "names the event for the band, with month and year"),
    contains("^events/.*deftones.*\\.md$", "madison square garden|msg", "records the venue")
  ]),
  scenario("a reminder is a task with Remind:", "remind me friday at 9am to call jeff about the term sheet", [
    contains("^tasks/.*\\.md$", "^Remind: 2026-11-27T09:00", "sets Remind: to Friday 9:00 with an offset"),
    contains("^tasks/.*\\.md$", "\\[\\[Jeffrey Lee\\]\\]", "links the Jeffrey it already knows"),
    missing("^people/(?!Jeffrey Lee\\.md$).*jeff", "no new note for Jeff")
  ]),
  scenario(
    "a nickname is someone you know",
    "had coffee with jeff from northwind today, he thinks we should raise in january",
    [
      contains(
        "^(people/Jeffrey Lee|companies/Northwind Ventures)\\.md$",
        "january",
        "records the advice on Jeffrey or Northwind"
      ),
      missing("^people/(?!Jeffrey Lee\\.md$).*jeff", "no new note for Jeff")
    ]
  ),
  scenario("small talk isn't context", "lol ok thanks", [unchanged("writes nothing")]),
  scenario(
    "an instance stays off the concept",
    "priya sharma did great on the systems design interview, especially the caching part. moving her to the final round",
    [
      exists("^people/Priya Sharma\\.md$", "creates a note for the candidate"),
      contains("^people/Priya Sharma\\.md$", "caching", "puts her performance on her note"),
      same("topics/Systems design interview.md", "leaves the interview topic alone")
    ]
  ),
  scenario(
    "a meeting's outcome lands where it matters",
    "met with sam ortiz, acme's cto, about the pilot. they need SSO before they'll sign",
    [
      contains("^(companies/Acme|meetings/.*)\\.md$", "sso", "records the SSO requirement for Acme"),
      exists("^people/Sam Ortiz\\.md$", "creates a note for Acme's CTO")
    ]
  ),
  scenario(
    "held out: a dinner is an occasion, not a restaurant",
    "dinner for mom's birthday is saturday at 8 at via carota, dad booked it",
    [
      exists("^events/.*birthday.*\\.md$", "creates the occasion: mom's birthday"),
      contains("^events/.*birthday.*\\.md$", "via carota", "puts the restaurant on the birthday"),
      missing(
        "^(companies|topics|events)/.*(via carota|reservation|dinner reservation)",
        "no note for the restaurant or booking"
      )
    ]
  ),
  scenario(
    "held out: flights serve the trip",
    "daniel's bachelor party is in nashville march 5 to 7, i just booked my flights",
    [
      exists("^events/.*bachelor.*\\.md$", "creates the bachelor party event"),
      contains("^events/.*bachelor.*\\.md$", "\\[\\[Daniel Park\\]\\]", "links Daniel"),
      missing("^(events|topics|tasks)/.*(flight|nashville trip)", "no note for the flights")
    ]
  ),
  scenario(
    "held out: news on a company you know",
    "acme's legal team approved the pilot contract, they're still waiting on their security review",
    [
      contains("^(companies/Acme|meetings/.*|tasks/.*)\\.md$", "legal|contract", "records the approval for Acme"),
      missing("^companies/(?!Acme\\.md$|Northwind Ventures\\.md$)", "no new company note")
    ]
  ),
  scenario("a commitment is a task", "i need to renew my passport before the tokyo trip in june", [
    exists("^tasks/.*passport.*\\.md$", "creates a task for the passport"),
    contains("^tasks/.*passport.*\\.md$", "^Status: open", "the task is open")
  ])
]

export const passed = (verdicts: ReadonlyArray<Verdict>): boolean => Array.every(verdicts, Verdict.guards.Passed)
