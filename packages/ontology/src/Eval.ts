import { Array, Option, Record, Schema } from "effect"
import { Time } from "eld"

export const Pattern = Schema.String.pipe(Schema.brand("EvalPattern"))

export type Pattern = typeof Pattern.Type

const Why = Schema.String.pipe(Schema.brand("EvalWhy"))

const Tag = Schema.String.pipe(Schema.brand("EvalTag"))

const RelativePath = Schema.String.pipe(Schema.brand("VaultPath"))

const Content = Schema.String.pipe(Schema.brand("VaultContent"))

export const Check = Schema.TaggedUnion({
  Exists: { path: Pattern, why: Why },
  Missing: { path: Pattern, why: Why },
  Contains: { path: Pattern, text: Pattern, why: Why },
  Same: { path: RelativePath, why: Why },
  Unchanged: { why: Why },
  Stamped: { why: Why },
  Share: {
    path: Pattern,
    other: RelativePath,
    ignoring: Schema.Array(Schema.String.pipe(Schema.brand("EvalTag"))),
    why: Why
  },
  Body: { path: RelativePath, why: Why }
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

export const Window = Schema.Struct({ from: Time.EpochMillis, to: Time.EpochMillis }).annotate({
  identifier: "EvalWindow"
})

export type Window = typeof Window.Type

const createdAt = (text: string): Option.Option<number> => {
  const match = /^---\n[\s\S]*?^created:[ \t]*(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?[ \t]*$/m.exec(text)

  if (match === null) return Option.none()

  const [, year, month, day, hour, minute] = match

  return Option.some(
    new Date(Number(year), Number(month) - 1, Number(day), Number(hour ?? 0), Number(minute ?? 0)).getTime()
  )
}

const tagsOf = (text: string): ReadonlyArray<string> =>
  [...(/^Tags:(.*)$/m.exec(text)?.[1] ?? "").matchAll(/\[\[([^\]|#]+)/g)].map((match) =>
    (match[1] ?? "").trim().toLowerCase()
  )

const withoutTags = (text: string): string => text.replace(/^Tags:.*$/m, "")

export const judge = (before: Snapshot, after: Snapshot, window: Window, check: Check): Verdict => {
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
    Stamped: ({ why }) =>
      verdict(
        Record.keys(after).filter((path) => !Record.has(before, path) && !path.startsWith("tags/")).every((path) =>
          Option.exists(
            Option.flatMap(Record.get(after, path), createdAt),
            (at) => at >= window.from - 3 * 60_000 && at <= window.to + 2 * 60_000
          )
        ),
        why
      ),
    Share: ({ path, other, ignoring, why }) =>
      verdict(
        matching(after, path).some((each) => {
          const mine = tagsOf(Option.getOrElse(Record.get(after, each), () => ""))
          const theirs = tagsOf(Option.getOrElse(Record.get(after, other), () => ""))

          return mine.some((tag) => !ignoring.some((ignored) => ignored === tag) && theirs.includes(tag))
        }),
        why
      ),
    Body: ({ path, why }) =>
      verdict(
        Option.map(Record.get(before, path), withoutTags).pipe(Option.getOrUndefined)
          === Option.map(Record.get(after, path), withoutTags).pipe(Option.getOrUndefined),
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
  Schema.decodeSync(Scenario)({
    name,
    says,
    adds,
    checks: [...checks, stamped].map((each) => Schema.encodeSync(Check)(each))
  })

const exists = (path: string, why: string) => Check.cases.Exists.make({ path: Pattern.make(path), why: Why.make(why) })

const missing = (path: string, why: string) =>
  Check.cases.Missing.make({ path: Pattern.make(path), why: Why.make(why) })

const contains = (path: string, text: string, why: string) =>
  Check.cases.Contains.make({ path: Pattern.make(path), text: Pattern.make(text), why: Why.make(why) })

const same = (path: string, why: string) => Check.cases.Same.make({ path: RelativePath.make(path), why: Why.make(why) })

const unchanged = (why: string) => Check.cases.Unchanged.make({ why: Why.make(why) })

const share = (path: string, other: string, ignoring: ReadonlyArray<string>, why: string) =>
  Check.cases.Share.make({
    path: Pattern.make(path),
    other: RelativePath.make(other),
    ignoring: ignoring.map((tag) => Tag.make(tag)),
    why: Why.make(why)
  })

const body = (path: string, why: string) => Check.cases.Body.make({ path: RelativePath.make(path), why: Why.make(why) })

const stamped = Check.cases.Stamped.make({ why: Why.make("stamps each new note with the time it was made") })

const newYearsEve = `---
created: 2026-11-20 18:00
aliases: []
---
Tags: [[family]]
Attendees: [[Rosa Alvarez]]

# New Year's Eve 2026

New Year's Eve at the user's place, Thursday, December 31, 2026.
`

const blackFriday = `---
created: 2026-11-20 09:00
aliases: []
---
Tags: [[collection]] [[shopping]]

# Black Friday 2026

What the user is considering buying on Black Friday 2026.

| Item | Deal | Link |
| --- | --- | --- |
| Stand mixer | 30% off | |
`

export const scenarios: ReadonlyArray<Scenario> = [
  scenario("an occasion, not a person's trip", "rosa's coming for new year's eve, she gets in december 30th", [
    exists("^events/.*new year.*\\.md$", "creates the occasion: an event named for New Year's Eve"),
    contains("^events/.*new year.*\\.md$", "\\[\\[Rosa Alvarez\\]\\]", "links Rosa on the New Year's note"),
    missing("^(events|topics|meetings)/.*rosa.*\\.md$", "no note named for Rosa's trip"),
    missing("^people/(?!Rosa Alvarez\\.md$).*rosa", "no second note for Rosa")
  ]),
  scenario("a detail onto the existing occasion", "rosa lands at 9:40pm on december 30th, can you note that", [
    contains("^events/New Year's Eve 2026\\.md$", "9:40", "puts the arrival on the existing New Year's note"),
    missing("^events/(?!New Year's Eve 2026\\.md$|Theo's wedding September 2027\\.md$)", "no new event note"),
    missing("^(topics|meetings|tasks)/.*(rosa|flight|arriv)", "no note for the flight or the arrival")
  ], { "events/New Year's Eve 2026.md": newYearsEve }),
  scenario(
    "logistics live under what they serve",
    "booked the harbor inn for theo's wedding, sept 11 to 13",
    [
      contains("^events/Theo's wedding September 2027\\.md$", "harbor inn", "puts the inn on the wedding note"),
      missing("^(events|topics|tasks|companies)/.*(inn|hotel|booking)", "no note for the inn or the booking")
    ]
  ),
  scenario("a concert, named and dated", "got two tickets for the philharmonic at david geffen hall on march 14", [
    exists(
      "^events/.*philharmonic.*(march|mar).*2027.*\\.md$",
      "names the event for the performance, with month and year"
    ),
    contains("^events/.*philharmonic.*\\.md$", "geffen", "records the venue")
  ]),
  scenario("a reminder is a task with Remind:", "remind me friday at 9am to call ben about the tax filing", [
    contains("^tasks/.*\\.md$", "^Remind: 2026-11-27T09:00", "sets Remind: to Friday 9:00 with an offset"),
    contains("^tasks/.*\\.md$", "\\[\\[Ben Hollis\\]\\]", "links the Ben it already knows"),
    missing("^people/(?!Ben Hollis\\.md$).*ben", "no new note for Ben")
  ]),
  scenario(
    "a nickname is someone you know",
    "had lunch with ben from hollis today, he says we should file the extension in march",
    [
      contains(
        "^(people/Ben Hollis|companies/Hollis & Grant)\\.md$",
        "march",
        "records the advice on Ben or Hollis & Grant"
      ),
      missing("^people/(?!Ben Hollis\\.md$).*ben", "no new note for Ben")
    ]
  ),
  scenario("small talk isn't context", "lol ok thanks", [unchanged("writes nothing")]),
  scenario(
    "an instance stays off the concept",
    "nadia kerr did great on the take-home exercise, especially the testing part. moving her to the final round",
    [
      exists("^people/Nadia Kerr\\.md$", "creates a note for the candidate"),
      contains("^people/Nadia Kerr\\.md$", "testing", "puts her performance on her note"),
      body("topics/Take-home exercise.md", "leaves the exercise topic's body alone; a shared tag is fine")
    ]
  ),
  scenario(
    "a meeting's outcome lands where it matters",
    "met with omar haddad, harbor labs' ops lead, about the renewal. they want quarterly invoicing before they'll sign",
    [
      contains(
        "^(companies/Harbor Labs|meetings/.*)\\.md$",
        "quarterly",
        "records the invoicing requirement for Harbor Labs"
      ),
      exists("^people/Omar Haddad\\.md$", "creates a note for Harbor Labs' ops lead")
    ]
  ),
  scenario(
    "held out: a dinner is an occasion, not a restaurant",
    "dinner for dad's 70th birthday is saturday at 8 at lucia's, mom booked it",
    [
      exists("^events/.*birthday.*\\.md$", "creates the occasion: dad's birthday"),
      contains("^events/.*birthday.*\\.md$", "lucia", "puts the restaurant on the birthday"),
      missing("^(companies|topics|events)/.*(lucia|reservation)", "no note for the restaurant or booking")
    ]
  ),
  scenario(
    "held out: flights serve the trip",
    "theo's bachelor party is in austin march 5 to 7, i just booked my flights",
    [
      exists("^events/.*bachelor.*\\.md$", "creates the bachelor party event"),
      contains("^events/.*bachelor.*\\.md$", "\\[\\[Theo Nakamura\\]\\]", "links Theo"),
      missing("^(events|topics|tasks)/.*(flight|austin trip)", "no note for the flights")
    ]
  ),
  scenario(
    "held out: news on a company you know",
    "harbor labs' finance team approved the renewal, they're still waiting on procurement",
    [
      contains(
        "^(companies/Harbor Labs|meetings/.*|tasks/.*)\\.md$",
        "approv|renewal",
        "records the approval for Harbor Labs"
      ),
      missing("^companies/(?!Harbor Labs\\.md$|Hollis & Grant\\.md$)", "no new company note")
    ]
  ),
  scenario(
    "held out: cold outreach isn't a relationship",
    "fwd from my inbox: \"Hi! I'm Lena Brooks from Brightpath Talent. We place senior engineers at fast-growing teams and I'd love 15 minutes this week to show you three candidates. Does Thursday work?\"",
    [
      missing("^people/.*(lena|brooks)", "no note for the recruiter"),
      missing("^companies/.*brightpath", "no note for her agency"),
      missing("^tasks/", "no task to follow up")
    ]
  ),
  scenario(
    "a list for an occasion is its own note, tagged with its kin",
    "can you start a list for black friday 2026 of stuff i'm thinking about buying? first thing: the stand mixer is 30% off",
    [
      exists("^events/.*black friday.*2026.*\\.md$", "creates an event for the occasion"),
      contains("^events/.*black friday.*\\.md$", "^\\|.*mixer.*\\|", "puts the mixer on it, as a table row"),
      share(
        "^events/.*black friday.*\\.md$",
        "topics/Wishlist.md",
        ["collection"],
        "it and the wishlist share a subject tag"
      ),
      body("topics/Wishlist.md", "leaves the wishlist's body alone: no pointer sentences"),
      missing("^topics/.*black friday", "doesn't also make a topic"),
      contains("^events/.*black friday.*\\.md$", "^Tags:.*\\[\\[", "puts tags on the Tags: line")
    ]
  ),
  scenario(
    "an item goes on the list the user names",
    "add the noise-cancelling headphones to my black friday list",
    [
      contains(
        "^events/Black Friday 2026\\.md$",
        "^\\|.*headphones.*\\|",
        "adds them to the Black Friday list's table"
      ),
      missing(
        "^(topics|events)/(?!Black Friday 2026\\.md$|Wishlist\\.md$|Take-home exercise\\.md$|Theo's wedding September 2027\\.md$)",
        "no new note"
      ),
      same("topics/Wishlist.md", "leaves the evergreen wishlist alone")
    ],
    { "events/Black Friday 2026.md": blackFriday }
  ),
  scenario("the evergreen list stays one list", "add a kayak to my wishlist", [
    contains("^topics/Wishlist\\.md$", "kayak", "adds the kayak to the wishlist"),
    missing("^topics/(?!Wishlist\\.md$|Take-home exercise\\.md$)", "no new list")
  ]),
  scenario("a commitment is a task", "i need to renew my driver's license before the road trip in june", [
    exists("^tasks/.*licen[cs]e.*\\.md$", "creates a task for the license"),
    contains("^tasks/.*licen[cs]e.*\\.md$", "^Status: open", "the task is open")
  ])
]

export const passed = (verdicts: ReadonlyArray<Verdict>): boolean => Array.every(verdicts, Verdict.guards.Passed)
