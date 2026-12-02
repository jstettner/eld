import { Array, Option, Record, Schema } from "effect"
import { Time } from "eld"
import * as Conventions from "./Conventions.ts"
import * as Overview from "./Overview.ts"

export const Pattern = Schema.String.pipe(Schema.brand("EvalPattern"))

export type Pattern = typeof Pattern.Type

const Why = Schema.String.pipe(Schema.brand("EvalWhy"))

const Tag = Schema.String.pipe(Schema.brand("EvalTag"))

const RelativePath = Conventions.VaultPath

const Content = Schema.String.pipe(Schema.brand("VaultContent"))

export const Check = Schema.TaggedUnion({
  Exists: { path: Pattern, why: Why },
  Missing: { path: Pattern, why: Why },
  Contains: { path: Pattern, text: Pattern, why: Why },
  Lacks: { path: Pattern, text: Pattern, why: Why },
  Sections: { path: RelativePath, why: Why },
  Unchanged: { why: Why },
  Stamped: { why: Why },
  Valid: { why: Why },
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
  from: Schema.Literals(["user", "mail"]),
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

const sections = (text: Option.Option<string>): number =>
  Option.getOrElse(text, () => "").split("\n").filter((line) => line.startsWith("## ")).length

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
    Lacks: ({ path, text, why }) =>
      verdict(
        matching(after, path).length > 0 && matching(after, path).every((each) =>
          !new RegExp(text, "im").test(Option.getOrElse(Record.get(after, each), () => ""))
        ),
        why
      ),
    Sections: ({ path, why }) =>
      verdict(Record.has(after, path) && sections(Record.get(before, path)) === sections(Record.get(after, path)), why),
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
    Valid: ({ why }) => {
      const known = Conventions.catalog(Record.keys(after))

      return verdict(
        Record.keys(after).filter((path) =>
          Option.getOrUndefined(Record.get(before, path)) !== Option.getOrUndefined(Record.get(after, path))
        ).every((path) =>
          Conventions.problems(path, Overview.NoteText.make(Option.getOrElse(Record.get(after, path), () => "")), known)
            .length === 0
        ),
        why
      )
    },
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
  adds: Readonly<Record<string, string>> = {},
  from: Scenario["from"] = "user"
): Scenario =>
  Schema.decodeSync(Scenario)({
    name,
    from,
    says,
    adds,
    checks: [...checks, stamped, valid].map((each) => Schema.encodeSync(Check)(each))
  })

const exists = (path: string, why: string) => Check.cases.Exists.make({ path: Pattern.make(path), why: Why.make(why) })

const missing = (path: string, why: string) =>
  Check.cases.Missing.make({ path: Pattern.make(path), why: Why.make(why) })

const contains = (path: string, text: string, why: string) =>
  Check.cases.Contains.make({ path: Pattern.make(path), text: Pattern.make(text), why: Why.make(why) })

const lacks = (path: string, text: string, why: string) =>
  Check.cases.Lacks.make({ path: Pattern.make(path), text: Pattern.make(text), why: Why.make(why) })

const sectionsKept = (path: string, why: string) =>
  Check.cases.Sections.make({ path: RelativePath.make(path), why: Why.make(why) })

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

const valid = Check.cases.Valid.make({ why: Why.make("every note it wrote has the vault's note shape") })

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

const productionAlerts = `---
created: 2026-11-10 09:00
aliases: []
---
Tags:

# Production alerts

Error alerts from the user's app in production, as the error tracker reports them.

## November 4 image-upload escalation

The November 4 alert APP-290 reports a handled \`413 Payload Too Large\` from the image uploader. It names no affected
customer and no recovery.

## November 23 checkout escalation

Since November 23, 5:05 PM, the error tracker reports \`TimeoutError: payments gateway\` from the checkout service, all
on release 7c1d3e0. Issues so far: APP-311 (card checkout) and APP-312 (refunds).

## Log
- 2026-11-23 APP-311 and APP-312 escalated with TimeoutError: payments gateway, release 7c1d3e0.
`

const domainRenewal = `---
created: 2026-11-02 10:00
aliases: []
---
Tags: [[finances]]
Status: open
Due: 2026-12-01
Remind:

# Renew the domain

The user's domain, northpaw.dev, expires December 1, 2026. Renew it at the registrar before then.

## Log
- 2026-11-02 The registrar's first expiry notice arrived, 30 days out.
`

const harborCall = `---
created: 2026-11-20 14:00
aliases: []
---
Tags: [[client]]
Status: open
Due:
Remind: 2026-11-24T09:00:00-05:00

# Reschedule the renewal call with Harbor Labs

[[Harbor Labs]] asked to move Tuesday's 2:30 renewal call. The user needs to reschedule it or follow up by email.

## Log
- 2026-11-20 Harbor Labs asked to move the Tuesday call.
`

const dentalCleaning = `---
created: 2026-11-05 08:30
aliases: []
---
Tags:
Status: open
Due: 2026-12-15
Remind: 2026-11-30T10:00:00-05:00

# Book a dental cleaning

The user needs to book a cleaning before December 15, while this year's insurance still covers it.

## Log
- 2026-11-05 Insurance covers one more cleaning this year.
`

const alertMail = `From: alerts@tracker.example
Subject: APP-313 escalating: TimeoutError: payments gateway

Issue APP-313 is escalating in production.
TimeoutError: payments gateway
POST /checkout/gift-cards
release 7c1d3e0 · handled: yes`

const renewalMail = `From: billing@registrar.example
Subject: northpaw.dev expires in 7 days

Your domain northpaw.dev expires on December 1, 2026. Renew now to keep it.`

const webhookTopic = `---
created: 2026-11-18 11:00
aliases: []
---
Tags: [[client]]

# Harbor Labs webhook integration

Webhook sync between the user's service and [[Harbor Labs]]. PR #42 adds retry handling for delivery timeouts.

## Log
- 2026-11-18 Opened PR #42 for webhook retry handling.
`

const webhookPrTask = `---
created: 2026-11-18 11:05
aliases: []
---
Tags: [[client]]
Status: open
Due: 2026-11-25
Remind: 2026-11-24T10:00:00-05:00

# Merge Harbor Labs webhook retry PR

PR #42 for [[Harbor Labs]] webhook retry handling still needs review and merge. Next step: address feedback and land it before Wednesday.

## Log
- 2026-11-18 Opened PR #42 for Harbor Labs webhook retries.
`

const billingPrTask = `---
created: 2026-11-21 15:00
aliases: []
---
Tags: [[client]]
Status: open
Due:
Remind:

# Review PR 48 billing export

Review [[Harbor Labs]] billing export changes in PR #48 before release.

## Log
- 2026-11-21 PR #48 opened for billing export changes.
`

const ciFailureMail = `From: notifications@github.example
Subject: [northpaw/service] Run failed: CI - main (a4c91e2)

Run failed: CI - main (a4c91e2)
Workflow: CI
Branch: main
Commit: a4c91e2
Failed job: integration-tests (exit code 1)`

const unsubscribeTask = `---
created: 2026-11-15 09:00
aliases: []
---
Tags:
Status: open
Due:
Remind:

# Review unsubscribe candidates together

Marketing newsletters and recurring promos to review for unsubscribing together.

| Sender | Why |
| --- | --- |
| Daily Gadget Deals | Weekly promo newsletter |

## Log
- 2026-11-15 Started tracking newsletter unsubscribe candidates.
`

const coldPitchMail = `From: marcus.chen@apexoutbound.example
Subject: Quick question about your engineering roadmap

Hi there,

I noticed your team is scaling quickly and wanted to reach out directly. At Apex Outbound we connect engineering leaders with vetted staff engineers in under two weeks.

Would you have 15 minutes this Thursday to chat?

Best,
Marcus Chen
Account Executive, Apex Outbound`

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
      body("topics/Wishlist.md", "leaves the evergreen wishlist's body alone; a shared tag is fine")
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
  ]),
  scenario(
    "another alert for a known incident updates its entry",
    alertMail,
    [
      contains("^topics/Production alerts\\.md$", "APP-313", "records the new issue on the incident"),
      sectionsKept("topics/Production alerts.md", "adds no section for one more alert"),
      missing("^(topics|tasks)/(?!(Production alerts|Take-home exercise|Wishlist)\\.md$)", "no new note for the alert")
    ],
    { "topics/Production alerts.md": productionAlerts },
    "mail"
  ),
  scenario(
    "held out: a repeat notice for a known task",
    renewalMail,
    [
      sectionsKept("tasks/Renew the domain.md", "adds no section for one more notice"),
      missing("^tasks/(?!Renew the domain\\.md$)", "no second task for the renewal")
    ],
    { "tasks/Renew the domain.md": domainRenewal },
    "mail"
  ),
  scenario(
    "closing a task rewrites where it stands",
    "forget about rescheduling the harbor labs call, we're settling the renewal over email",
    [
      contains("^tasks/Reschedule the renewal call with Harbor Labs\\.md$", "^Status: done", "closes the task"),
      lacks("^tasks/Reschedule the renewal call with Harbor Labs\\.md$", "^Remind:[ \\t]*\\S", "clears the reminder"),
      lacks(
        "^tasks/Reschedule the renewal call with Harbor Labs\\.md$",
        "^(?!- ).*needs to reschedule",
        "the body no longer says it still needs doing"
      )
    ],
    { "tasks/Reschedule the renewal call with Harbor Labs.md": harborCall }
  ),
  scenario(
    "held out: done elsewhere, so the task says so",
    "never mind the dental cleaning, i already booked it myself for dec 10",
    [
      contains("^tasks/Book a dental cleaning\\.md$", "^Status: done", "closes the task"),
      lacks("^tasks/Book a dental cleaning\\.md$", "^Remind:[ \\t]*\\S", "clears the reminder"),
      lacks(
        "^tasks/Book a dental cleaning\\.md$",
        "^(?!- ).*needs to book",
        "the body no longer says it still needs booking"
      )
    ],
    { "tasks/Book a dental cleaning.md": dentalCleaning }
  ),
  scenario(
    "merged work closes its matching task and keeps its wikilinks",
    "oh btw, the harbor labs webhook retry PR (#42) is already merged",
    [
      contains("^tasks/Merge Harbor Labs webhook retry PR\\.md$", "^Status: done", "closes the matching open task"),
      lacks("^tasks/Merge Harbor Labs webhook retry PR\\.md$", "^Remind:[ \\t]*\\S", "clears the reminder"),
      lacks(
        "^tasks/Merge Harbor Labs webhook retry PR\\.md$",
        "^(?!- ).*(still needs|next step)",
        "rewrites pending and next-action prose"
      ),
      contains(
        "^tasks/Merge Harbor Labs webhook retry PR\\.md$",
        "\\[\\[Harbor Labs\\]\\]",
        "keeps the existing [[Harbor Labs]] wikilink intact"
      )
    ],
    {
      "topics/Harbor Labs webhook integration.md": webhookTopic,
      "tasks/Merge Harbor Labs webhook retry PR.md": webhookPrTask
    }
  ),
  scenario(
    "automated CI failure mail doesn't log onto an open PR review task",
    ciFailureMail,
    [
      lacks(
        "^tasks/Review PR 48 billing export\\.md$",
        "a4c91e2|CI|integration-tests|Run failed",
        "does not log the automated CI alert onto the PR task"
      ),
      sectionsKept("tasks/Review PR 48 billing export.md", "adds no section to the PR task"),
      missing(
        "^(topics|tasks)/(?!(Review PR 48 billing export|Take-home exercise|Wishlist)\\.md$)",
        "creates no new note for the CI alert"
      )
    ],
    { "tasks/Review PR 48 billing export.md": billingPrTask },
    "mail"
  ),
  scenario(
    "cold 1:1 sales outreach stays out of the unsubscribe-review task",
    coldPitchMail,
    [
      unchanged("leaves the vault untouched: cold 1:1 outreach doesn't belong on the unsubscribe list or in any note")
    ],
    { "tasks/Review unsubscribe candidates together.md": unsubscribeTask },
    "mail"
  )
]

export const passed = (verdicts: ReadonlyArray<Verdict>): boolean => Array.every(verdicts, Verdict.guards.Passed)
