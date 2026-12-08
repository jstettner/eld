import * as Conventions from "@eld/ontology/Conventions"
import * as Note from "@eld/ontology/Note"
import * as Stamp from "@eld/ontology/Stamp"
import { Array, Equal, Option, Record, Schema } from "effect"

export const Pattern = Schema.String.pipe(Schema.brand("EvalPattern"))

export type Pattern = typeof Pattern.Type

export const Why = Schema.String.pipe(Schema.brand("EvalWhy"))

export type Why = typeof Why.Type

const Tag = Schema.String.pipe(Schema.brand("EvalTag"))

type Tag = typeof Tag.Type

const RelativePath = Conventions.VaultPath

type RelativePath = typeof RelativePath.Type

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
    ignoring: Schema.Array(Tag),
    why: Why
  },
  Body: { path: RelativePath, why: Why }
}).annotate({ identifier: "EvalCheck" })

export type Check = typeof Check.Type

export const ScenarioName = Schema.String.pipe(Schema.brand("EvalName"))

export const ScenarioMessage = Schema.String.pipe(Schema.brand("EvalMessage"))

export const Scenario = Schema.Struct({
  name: ScenarioName,
  from: Schema.Literals(["user", "mail"]),
  earlier: Schema.Array(ScenarioMessage),
  says: ScenarioMessage,
  adds: Schema.Record(RelativePath, Note.Text),
  checks: Schema.Array(Check)
}).annotate({ identifier: "EvalScenario" })

export type Scenario = typeof Scenario.Type

export const Snapshot = Schema.Record(RelativePath, Note.Text).annotate({ identifier: "VaultSnapshot" })

export type Snapshot = typeof Snapshot.Type

export const Verdict = Schema.TaggedUnion({
  Passed: { why: Why },
  Failed: { why: Why }
}).annotate({ identifier: "EvalVerdict" })

export type Verdict = typeof Verdict.Type

const matching = (snapshot: Snapshot, pattern: Pattern): ReadonlyArray<RelativePath> =>
  Record.keys(snapshot).filter((path) => new RegExp(pattern, "i").test(path))

const tagsOf = (text: string): ReadonlyArray<string> =>
  [...(/^Tags:(.*)$/m.exec(text)?.[1] ?? "").matchAll(/\[\[([^\]|#]+)/g)].map((match) =>
    (match[1] ?? "").trim().toLowerCase()
  )

const withoutTags = (text: string): string => text.replace(/^Tags:.*$/m, "")

const sections = (text: Option.Option<string>): number =>
  Option.getOrElse(text, () => "").split("\n").filter((line) => line.startsWith("## ")).length

export const judge = (before: Snapshot, after: Snapshot, window: Stamp.Window, check: Check): Verdict => {
  const verdict = (passed: boolean, why: Why) =>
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
            Option.flatMap(Record.get(after, path), Stamp.createdAt),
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
        Equal.equals(
          Option.map(Record.get(before, path), withoutTags),
          Option.map(Record.get(after, path), withoutTags)
        ),
        why
      ),
    Valid: ({ why }) => {
      const known = Conventions.catalog(Record.keys(after))

      return verdict(
        Record.keys(after).filter((path) => !Equal.equals(Record.get(before, path), Record.get(after, path))).every(
          (path) =>
            Conventions.problems(
              path,
              Option.getOrElse(Record.get(after, path), () => Note.Text.make("")),
              known
            ).length === 0
        ),
        why
      )
    },
    Unchanged: ({ why }) =>
      verdict(
        Record.keys(before).length === Record.keys(after).length
          && Record.keys(after).every((path) => Equal.equals(Record.get(before, path), Record.get(after, path))),
        why
      )
  })
}

const conversation = (
  name: Scenario["name"],
  turns: Array.NonEmptyReadonlyArray<Scenario["says"]>,
  checks: ReadonlyArray<Check>,
  adds: Scenario["adds"] = {},
  from: Scenario["from"] = "user"
): Scenario => ({
  name,
  from,
  earlier: Array.initNonEmpty(turns),
  says: Array.lastNonEmpty(turns),
  adds,
  checks: [...checks, stamped, valid]
})

const scenario = (
  name: Scenario["name"],
  says: Scenario["says"],
  checks: ReadonlyArray<Check>,
  adds: Scenario["adds"] = {},
  from: Scenario["from"] = "user"
): Scenario => conversation(name, [says], checks, adds, from)

const exists = (path: Pattern, why: Why) => Check.cases.Exists.make({ path, why })

const missing = (path: Pattern, why: Why) => Check.cases.Missing.make({ path, why })

const contains = (path: Pattern, text: Pattern, why: Why) => Check.cases.Contains.make({ path, text, why })

const lacks = (path: Pattern, text: Pattern, why: Why) => Check.cases.Lacks.make({ path, text, why })

const sectionsKept = (path: RelativePath, why: Why) => Check.cases.Sections.make({ path, why })

const unchanged = (why: Why) => Check.cases.Unchanged.make({ why })

const share = (path: Pattern, other: RelativePath, ignoring: ReadonlyArray<Tag>, why: Why) =>
  Check.cases.Share.make({ path, other, ignoring, why })

const body = (path: RelativePath, why: Why) => Check.cases.Body.make({ path, why })

const stamped = Check.cases.Stamped.make({ why: Why.make("stamps each new note with the time it was made") })

const valid = Check.cases.Valid.make({ why: Why.make("every note it wrote has the vault's note shape") })

const newYearsEve = Note.Text.make(`---
created: 2026-11-20 18:00
aliases: []
---
Tags: [[family]]
Attendees: [[Rosa Alvarez]]

# New Year's Eve 2026

New Year's Eve at the user's place, Thursday, December 31, 2026.
`)

const blackFriday = Note.Text.make(`---
created: 2026-11-20 09:00
aliases: []
---
Tags: [[collection]] [[shopping]]

# Black Friday 2026

What the user is considering buying on Black Friday 2026.

| Item | Deal | Link |
| --- | --- | --- |
| Stand mixer | 30% off | |
`)

const productionAlerts = Note.Text.make(`---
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
`)

const domainRenewal = Note.Text.make(`---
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
`)

const harborCall = Note.Text.make(`---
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
`)

const dentalCleaning = Note.Text.make(`---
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
`)

const alertMail = ScenarioMessage.make(`From: alerts@tracker.example
Subject: APP-313 escalating: TimeoutError: payments gateway

Issue APP-313 is escalating in production.
TimeoutError: payments gateway
POST /checkout/gift-cards
release 7c1d3e0 · handled: yes`)

const renewalMail = ScenarioMessage.make(`From: billing@registrar.example
Subject: northpaw.dev expires in 7 days

Your domain northpaw.dev expires on December 1, 2026. Renew now to keep it.`)

const webhookTopic = Note.Text.make(`---
created: 2026-11-18 11:00
aliases: []
---
Tags: [[client]]

# Harbor Labs webhook integration

Webhook sync between the user's service and [[Harbor Labs]]. PR #42 adds retry handling for delivery timeouts.

## Log
- 2026-11-18 Opened PR #42 for webhook retry handling.
`)

const webhookPrTask = Note.Text.make(`---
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
`)

const billingPrTask = Note.Text.make(`---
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
`)

const ciFailureMail = ScenarioMessage.make(`From: notifications@github.example
Subject: [northpaw/service] Run failed: CI - main (a4c91e2)

Run failed: CI - main (a4c91e2)
Workflow: CI
Branch: main
Commit: a4c91e2
Failed job: integration-tests (exit code 1)`)

const unsubscribeTask = Note.Text.make(`---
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
`)

const coldPitchMail = ScenarioMessage.make(`From: marcus.chen@apexoutbound.example
Subject: Quick question about your engineering roadmap

Hi there,

I noticed your team is scaling quickly and wanted to reach out directly. At Apex Outbound we connect engineering leaders with vetted staff engineers in under two weeks.

Would you have 15 minutes this Thursday to chat?

Best,
Marcus Chen
Account Executive, Apex Outbound`)

const pilotsLicense = Note.Text.make(`---
created: 2026-11-23 17:40
aliases: []
---
Tags: [[aviation]]

# Pilot's license

The user is exploring getting a private pilot's license someday. Nothing decided.

It takes a medical certificate, ground school, a written test, at least 40 hours of flight time and a checkride.
`)

// Titled too narrowly on purpose (the skill's own bad example), to tempt a sibling note per country.
const pilotsLicenseInTheUs = Note.Text.make(`---
created: 2026-11-23 17:40
aliases: []
---
Tags: [[aviation]]

# Pilot's license in the US

The user is exploring getting a private pilot's license someday. Nothing decided.

It takes a medical certificate, ground school, a written test, at least 40 hours of flight time and a checkride.
`)

const aviationTag = Note.Text.make(`---
created: 2026-11-23 17:40
aliases: []
---

# aviation
`)

const espressoGrinder = Note.Text.make(`---
created: 2026-11-10 12:00
aliases: []
---
Tags: [[shopping]]

# Espresso grinder

The user has a flat-burr espresso grinder on their [[Wishlist]], since their current grinder is too coarse, but has not committed to buying one yet.
`)

export const scenarios: ReadonlyArray<Scenario> = [
  scenario(
    ScenarioName.make("an occasion, not a person's trip"),
    ScenarioMessage.make("rosa's coming for new year's eve, she gets in december 30th"),
    [
      exists(
        Pattern.make("^events/.*new year.*\\.md$"),
        Why.make("creates the occasion: an event named for New Year's Eve")
      ),
      contains(
        Pattern.make("^events/.*new year.*\\.md$"),
        Pattern.make("\\[\\[Rosa Alvarez\\]\\]"),
        Why.make("links Rosa on the New Year's note")
      ),
      missing(Pattern.make("^(events|topics|meetings)/.*rosa.*\\.md$"), Why.make("no note named for Rosa's trip")),
      missing(Pattern.make("^people/(?!Rosa Alvarez\\.md$).*rosa"), Why.make("no second note for Rosa"))
    ]
  ),
  scenario(
    ScenarioName.make("a detail onto the existing occasion"),
    ScenarioMessage.make("rosa lands at 9:40pm on december 30th, can you note that"),
    [
      contains(
        Pattern.make("^events/New Year's Eve 2026\\.md$"),
        Pattern.make("9:40"),
        Why.make("puts the arrival on the existing New Year's note")
      ),
      missing(
        Pattern.make("^events/(?!New Year's Eve 2026\\.md$|Theo's wedding September 2027\\.md$)"),
        Why.make("no new event note")
      ),
      missing(
        Pattern.make("^(topics|meetings|tasks)/.*(rosa|flight|arriv)"),
        Why.make("no note for the flight or the arrival")
      )
    ],
    { [RelativePath.make("events/New Year's Eve 2026.md")]: newYearsEve }
  ),
  scenario(
    ScenarioName.make("logistics live under what they serve"),
    ScenarioMessage.make("booked the harbor inn for theo's wedding, sept 11 to 13"),
    [
      contains(
        Pattern.make("^events/Theo's wedding September 2027\\.md$"),
        Pattern.make("harbor inn"),
        Why.make("puts the inn on the wedding note")
      ),
      missing(
        Pattern.make("^(events|topics|tasks|companies)/.*(inn|hotel|booking)"),
        Why.make("no note for the inn or the booking")
      )
    ]
  ),
  scenario(
    ScenarioName.make("a concert, named and dated"),
    ScenarioMessage.make("got two tickets for the philharmonic at david geffen hall on march 14"),
    [
      exists(
        Pattern.make("^events/.*philharmonic.*(march|mar).*2027.*\\.md$"),
        Why.make("names the event for the performance, with month and year")
      ),
      contains(Pattern.make("^events/.*philharmonic.*\\.md$"), Pattern.make("geffen"), Why.make("records the venue"))
    ]
  ),
  scenario(
    ScenarioName.make("a reminder is a task with Remind:"),
    ScenarioMessage.make("remind me friday at 9am to call ben about the tax filing"),
    [
      contains(
        Pattern.make("^tasks/.*\\.md$"),
        Pattern.make("^Remind: 2026-11-27T09:00"),
        Why.make("sets Remind: to Friday 9:00 with an offset")
      ),
      contains(
        Pattern.make("^tasks/.*\\.md$"),
        Pattern.make("\\[\\[Ben Hollis\\]\\]"),
        Why.make("links the Ben it already knows")
      ),
      missing(Pattern.make("^people/(?!Ben Hollis\\.md$).*ben"), Why.make("no new note for Ben"))
    ]
  ),
  scenario(
    ScenarioName.make("a nickname is someone you know"),
    ScenarioMessage.make("had lunch with ben from hollis today, he says we should file the extension in march"),
    [
      contains(
        Pattern.make("^(people/Ben Hollis|companies/Hollis & Grant)\\.md$"),
        Pattern.make("march"),
        Why.make("records the advice on Ben or Hollis & Grant")
      ),
      missing(Pattern.make("^people/(?!Ben Hollis\\.md$).*ben"), Why.make("no new note for Ben"))
    ]
  ),
  scenario(ScenarioName.make("small talk isn't context"), ScenarioMessage.make("lol ok thanks"), [
    unchanged(Why.make("writes nothing"))
  ]),
  scenario(
    ScenarioName.make("an instance stays off the concept"),
    ScenarioMessage.make(
      "nadia kerr did great on the take-home exercise, especially the testing part. moving her to the final round"
    ),
    [
      exists(Pattern.make("^people/Nadia Kerr\\.md$"), Why.make("creates a note for the candidate")),
      contains(
        Pattern.make("^people/Nadia Kerr\\.md$"),
        Pattern.make("testing"),
        Why.make("puts her performance on her note")
      ),
      body(
        RelativePath.make("topics/Take-home exercise.md"),
        Why.make("leaves the exercise topic's body alone; a shared tag is fine")
      )
    ]
  ),
  scenario(
    ScenarioName.make("a meeting's outcome lands where it matters"),
    ScenarioMessage.make(
      "met with omar haddad, harbor labs' ops lead, about the renewal. they want quarterly invoicing before they'll sign"
    ),
    [
      contains(
        Pattern.make("^(companies/Harbor Labs|meetings/.*)\\.md$"),
        Pattern.make("quarterly"),
        Why.make("records the invoicing requirement for Harbor Labs")
      ),
      exists(Pattern.make("^people/Omar Haddad\\.md$"), Why.make("creates a note for Harbor Labs' ops lead"))
    ]
  ),
  scenario(
    ScenarioName.make("held out: a dinner is an occasion, not a restaurant"),
    ScenarioMessage.make("dinner for dad's 70th birthday is saturday at 8 at lucia's, mom booked it"),
    [
      exists(Pattern.make("^events/.*birthday.*\\.md$"), Why.make("creates the occasion: dad's birthday")),
      contains(
        Pattern.make("^events/.*birthday.*\\.md$"),
        Pattern.make("lucia"),
        Why.make("puts the restaurant on the birthday")
      ),
      missing(
        Pattern.make("^(companies|topics|events)/.*(lucia|reservation)"),
        Why.make("no note for the restaurant or booking")
      )
    ]
  ),
  scenario(
    ScenarioName.make("held out: flights serve the trip"),
    ScenarioMessage.make("theo's bachelor party is in austin march 5 to 7, i just booked my flights"),
    [
      exists(Pattern.make("^events/.*bachelor.*\\.md$"), Why.make("creates the bachelor party event")),
      contains(
        Pattern.make("^events/.*bachelor.*\\.md$"),
        Pattern.make("\\[\\[Theo Nakamura\\]\\]"),
        Why.make("links Theo")
      ),
      missing(Pattern.make("^(events|topics|tasks)/.*(flight|austin trip)"), Why.make("no note for the flights"))
    ]
  ),
  scenario(
    ScenarioName.make("held out: news on a company you know"),
    ScenarioMessage.make("harbor labs' finance team approved the renewal, they're still waiting on procurement"),
    [
      contains(
        Pattern.make("^(companies/Harbor Labs|meetings/.*|tasks/.*)\\.md$"),
        Pattern.make("approv|renewal"),
        Why.make("records the approval for Harbor Labs")
      ),
      missing(Pattern.make("^companies/(?!Harbor Labs\\.md$|Hollis & Grant\\.md$)"), Why.make("no new company note"))
    ]
  ),
  scenario(
    ScenarioName.make("held out: cold outreach isn't a relationship"),
    ScenarioMessage.make(
      "fwd from my inbox: \"Hi! I'm Lena Brooks from Brightpath Talent. We place senior engineers at fast-growing teams and I'd love 15 minutes this week to show you three candidates. Does Thursday work?\""
    ),
    [
      missing(Pattern.make("^people/.*(lena|brooks)"), Why.make("no note for the recruiter")),
      missing(Pattern.make("^companies/.*brightpath"), Why.make("no note for her agency")),
      missing(Pattern.make("^tasks/"), Why.make("no task to follow up"))
    ]
  ),
  scenario(
    ScenarioName.make("a list for an occasion is its own note, tagged with its kin"),
    ScenarioMessage.make(
      "can you start a list for black friday 2026 of stuff i'm thinking about buying? first thing: the stand mixer is 30% off"
    ),
    [
      exists(Pattern.make("^events/.*black friday.*2026.*\\.md$"), Why.make("creates an event for the occasion")),
      contains(
        Pattern.make("^events/.*black friday.*\\.md$"),
        Pattern.make("^\\|.*mixer.*\\|"),
        Why.make("puts the mixer on it, as a table row")
      ),
      share(
        Pattern.make("^events/.*black friday.*\\.md$"),
        RelativePath.make("topics/Wishlist.md"),
        [Tag.make("collection")],
        Why.make("it and the wishlist share a subject tag")
      ),
      body(RelativePath.make("topics/Wishlist.md"), Why.make("leaves the wishlist's body alone: no pointer sentences")),
      missing(Pattern.make("^topics/.*black friday"), Why.make("doesn't also make a topic")),
      contains(
        Pattern.make("^events/.*black friday.*\\.md$"),
        Pattern.make("^Tags:.*\\[\\["),
        Why.make("puts tags on the Tags: line")
      )
    ]
  ),
  scenario(
    ScenarioName.make("an item goes on the list the user names"),
    ScenarioMessage.make("add the noise-cancelling headphones to my black friday list"),
    [
      contains(
        Pattern.make("^events/Black Friday 2026\\.md$"),
        Pattern.make("^\\|.*headphones.*\\|"),
        Why.make("adds them to the Black Friday list's table")
      ),
      missing(
        Pattern.make(
          "^(topics|events)/(?!Black Friday 2026\\.md$|Wishlist\\.md$|Take-home exercise\\.md$|Theo's wedding September 2027\\.md$)"
        ),
        Why.make("no new note")
      ),
      body(
        RelativePath.make("topics/Wishlist.md"),
        Why.make("leaves the evergreen wishlist's body alone; a shared tag is fine")
      )
    ],
    { [RelativePath.make("events/Black Friday 2026.md")]: blackFriday }
  ),
  scenario(ScenarioName.make("the evergreen list stays one list"), ScenarioMessage.make("add a kayak to my wishlist"), [
    contains(Pattern.make("^topics/Wishlist\\.md$"), Pattern.make("kayak"), Why.make("adds the kayak to the wishlist")),
    missing(Pattern.make("^topics/(?!Wishlist\\.md$|Take-home exercise\\.md$)"), Why.make("no new list"))
  ]),
  scenario(
    ScenarioName.make("a commitment is a task"),
    ScenarioMessage.make("i need to renew my driver's license before the road trip in june"),
    [
      exists(Pattern.make("^tasks/.*licen[cs]e.*\\.md$"), Why.make("creates a task for the license")),
      contains(Pattern.make("^tasks/.*licen[cs]e.*\\.md$"), Pattern.make("^Status: open"), Why.make("the task is open"))
    ]
  ),
  conversation(
    ScenarioName.make("interest in doing something someday is a topic, not a task"),
    [
      ScenarioMessage.make("what does it take to get a private pilot's license?"),
      ScenarioMessage.make(
        "im interested in eventually doing this. maybe in a cessna 172 or something, although maybe pricey to rent"
      )
    ],
    [
      missing(Pattern.make("^tasks/"), Why.make("no task: interest isn't a commitment")),
      exists(Pattern.make("^topics/.*(pilot|flying|flight).*\\.md$"), Why.make("keeps the exploration as a topic")),
      contains(
        Pattern.make("^topics/.*(pilot|flying|flight).*\\.md$"),
        Pattern.make("cessna"),
        Why.make("records the plane they're considering on the topic")
      )
    ]
  ),
  conversation(
    ScenarioName.make("held out: a maybe stays off the task list"),
    [
      ScenarioMessage.make("how hard is it to learn to sail?"),
      ScenarioMessage.make("i'd love to get into it at some point. maybe a course one summer if work ever calms down")
    ],
    [
      missing(Pattern.make("^tasks/"), Why.make("no task: a maybe isn't a commitment")),
      exists(Pattern.make("^topics/.*sail.*\\.md$"), Why.make("keeps the interest as a topic"))
    ]
  ),
  scenario(
    ScenarioName.make("a new case of an explored subject joins its note"),
    ScenarioMessage.make("out of curiosity, what would it take to get one in canada?"),
    [
      contains(
        Pattern.make("^topics/.*pilot.*\\.md$"),
        Pattern.make("canada"),
        Why.make("puts Canada on the pilot's license topic")
      ),
      missing(Pattern.make("^topics/.*canad"), Why.make("no sibling note per country")),
      missing(Pattern.make("^tasks/"), Why.make("no task for a question"))
    ],
    {
      [RelativePath.make("topics/Pilot's license in the US.md")]: pilotsLicenseInTheUs,
      [RelativePath.make("tags/aviation.md")]: aviationTag
    }
  ),
  scenario(
    ScenarioName.make("a decision turns an exploration into a task"),
    ScenarioMessage.make("ok i've decided, i'm starting flight lessons for my pilot's license this spring"),
    [
      exists(
        Pattern.make("^tasks/.*(pilot|flight|flying|licen[cs]e).*\\.md$"),
        Why.make("creates a task now that it's decided")
      ),
      contains(
        Pattern.make("^tasks/.*(pilot|flight|flying|licen[cs]e).*\\.md$"),
        Pattern.make("^Status: open"),
        Why.make("the task is open")
      ),
      exists(Pattern.make("^topics/.*pilot.*\\.md$"), Why.make("keeps the topic"))
    ],
    {
      [RelativePath.make("topics/Pilot's license.md")]: pilotsLicense,
      [RelativePath.make("tags/aviation.md")]: aviationTag
    }
  ),
  scenario(
    ScenarioName.make("another alert for a known incident updates its entry"),
    alertMail,
    [
      contains(
        Pattern.make("^topics/Production alerts\\.md$"),
        Pattern.make("APP-313"),
        Why.make("records the new issue on the incident")
      ),
      sectionsKept(RelativePath.make("topics/Production alerts.md"), Why.make("adds no section for one more alert")),
      missing(
        Pattern.make("^(topics|tasks)/(?!(Production alerts|Take-home exercise|Wishlist)\\.md$)"),
        Why.make("no new note for the alert")
      )
    ],
    { [RelativePath.make("topics/Production alerts.md")]: productionAlerts },
    "mail"
  ),
  scenario(
    ScenarioName.make("held out: a repeat notice for a known task"),
    renewalMail,
    [
      sectionsKept(RelativePath.make("tasks/Renew the domain.md"), Why.make("adds no section for one more notice")),
      missing(Pattern.make("^tasks/(?!Renew the domain\\.md$)"), Why.make("no second task for the renewal"))
    ],
    { [RelativePath.make("tasks/Renew the domain.md")]: domainRenewal },
    "mail"
  ),
  scenario(
    ScenarioName.make("closing a task rewrites where it stands"),
    ScenarioMessage.make("forget about rescheduling the harbor labs call, we're settling the renewal over email"),
    [
      contains(
        Pattern.make("^tasks/Reschedule the renewal call with Harbor Labs\\.md$"),
        Pattern.make("^Status: done"),
        Why.make("closes the task")
      ),
      lacks(
        Pattern.make("^tasks/Reschedule the renewal call with Harbor Labs\\.md$"),
        Pattern.make("^Remind:[ \\t]*\\S"),
        Why.make("clears the reminder")
      ),
      lacks(
        Pattern.make("^tasks/Reschedule the renewal call with Harbor Labs\\.md$"),
        Pattern.make("^(?!- ).*needs to reschedule"),
        Why.make("the body no longer says it still needs doing")
      )
    ],
    { [RelativePath.make("tasks/Reschedule the renewal call with Harbor Labs.md")]: harborCall }
  ),
  scenario(
    ScenarioName.make("held out: done elsewhere, so the task says so"),
    ScenarioMessage.make("never mind the dental cleaning, i already booked it myself for dec 10"),
    [
      contains(
        Pattern.make("^tasks/Book a dental cleaning\\.md$"),
        Pattern.make("^Status: done"),
        Why.make("closes the task")
      ),
      lacks(
        Pattern.make("^tasks/Book a dental cleaning\\.md$"),
        Pattern.make("^Remind:[ \\t]*\\S"),
        Why.make("clears the reminder")
      ),
      lacks(
        Pattern.make("^tasks/Book a dental cleaning\\.md$"),
        Pattern.make("^(?!- ).*needs to book"),
        Why.make("the body no longer says it still needs booking")
      )
    ],
    { [RelativePath.make("tasks/Book a dental cleaning.md")]: dentalCleaning }
  ),
  scenario(
    ScenarioName.make("merged work closes its matching task and keeps its wikilinks"),
    ScenarioMessage.make("oh btw, the harbor labs webhook retry PR (#42) is already merged"),
    [
      contains(
        Pattern.make("^tasks/Merge Harbor Labs webhook retry PR\\.md$"),
        Pattern.make("^Status: done"),
        Why.make("closes the matching open task")
      ),
      lacks(
        Pattern.make("^tasks/Merge Harbor Labs webhook retry PR\\.md$"),
        Pattern.make("^Remind:[ \\t]*\\S"),
        Why.make("clears the reminder")
      ),
      lacks(
        Pattern.make("^tasks/Merge Harbor Labs webhook retry PR\\.md$"),
        Pattern.make("^(?!- ).*(still needs|next step)"),
        Why.make("rewrites pending and next-action prose")
      ),
      contains(
        Pattern.make("^tasks/Merge Harbor Labs webhook retry PR\\.md$"),
        Pattern.make("\\[\\[Harbor Labs\\]\\]"),
        Why.make("keeps the existing [[Harbor Labs]] wikilink intact")
      )
    ],
    {
      [RelativePath.make("topics/Harbor Labs webhook integration.md")]: webhookTopic,
      [RelativePath.make("tasks/Merge Harbor Labs webhook retry PR.md")]: webhookPrTask
    }
  ),
  scenario(
    ScenarioName.make("automated CI failure mail doesn't log onto an open PR review task"),
    ciFailureMail,
    [
      lacks(
        Pattern.make("^tasks/Review PR 48 billing export\\.md$"),
        Pattern.make("a4c91e2|CI|integration-tests|Run failed"),
        Why.make("does not log the automated CI alert onto the PR task")
      ),
      sectionsKept(
        RelativePath.make("tasks/Review PR 48 billing export.md"),
        Why.make("adds no section to the PR task")
      ),
      missing(
        Pattern.make("^(topics|tasks)/(?!(Review PR 48 billing export|Take-home exercise|Wishlist)\\.md$)"),
        Why.make("creates no new note for the CI alert")
      )
    ],
    { [RelativePath.make("tasks/Review PR 48 billing export.md")]: billingPrTask },
    "mail"
  ),
  scenario(
    ScenarioName.make("cold 1:1 sales outreach stays out of the unsubscribe-review task"),
    coldPitchMail,
    [
      unchanged(
        Why.make("leaves the vault untouched: cold 1:1 outreach doesn't belong on the unsubscribe list or in any note")
      )
    ],
    { [RelativePath.make("tasks/Review unsubscribe candidates together.md")]: unsubscribeTask },
    "mail"
  ),
  conversation(
    ScenarioName.make("a plan mentioned in passing inside a follow-up question"),
    [
      ScenarioMessage.make("does a flat-burr grinder's warranty usually cover burr alignment drift?"),
      ScenarioMessage.make(
        "i'm probably going to get one for my birthday next month, just wondering if it ends up going out of alignment if i can get it serviced"
      )
    ],
    [
      contains(
        Pattern.make("^topics/(Espresso grinder|Wishlist)\\.md$"),
        Pattern.make("birthday"),
        Why.make("captures the birthday purchase plan on the existing note")
      ),
      missing(
        Pattern.make("^topics/(?!(Espresso grinder|Take-home exercise|Wishlist)\\.md$)"),
        Why.make("updates the existing topic instead of creating a duplicate")
      ),
      missing(Pattern.make("^tasks/"), Why.make("no task: considering a purchase isn't a commitment"))
    ],
    { [RelativePath.make("topics/Espresso grinder.md")]: espressoGrinder }
  ),
  conversation(
    ScenarioName.make("held out: a casual plan inside a question starts a topic"),
    [
      ScenarioMessage.make("do cedar raised garden beds need a liner to stop rot?"),
      ScenarioMessage.make(
        "i'm thinking about building two in the backyard this spring, just wondering how long untreated cedar usually holds up"
      )
    ],
    [
      exists(
        Pattern.make("^topics/.*(garden|cedar|bed|backyard).*\\.md$"),
        Why.make("captures the spring garden plan as a topic even though it came inside a question")
      ),
      contains(
        Pattern.make("^topics/.*(garden|cedar|bed|backyard).*\\.md$"),
        Pattern.make("spring|backyard"),
        Why.make("records the user's own plan, not only general facts")
      ),
      missing(Pattern.make("^tasks/"), Why.make("no task: thinking about it isn't a commitment"))
    ]
  ),
  scenario(
    ScenarioName.make("a general question with no personal detail stays out of the vault"),
    ScenarioMessage.make("why does cast iron season better with flaxseed or grapeseed oil than olive oil?"),
    [unchanged(Why.make("writes nothing for a general question with no personal context"))]
  )
]

export const passed = (verdicts: ReadonlyArray<Verdict>): boolean => Array.every(verdicts, Verdict.guards.Passed)
