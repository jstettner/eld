import * as Conventions from "@eld/ontology/Conventions"
import * as Graph from "@eld/ontology/Graph"
import * as Note from "@eld/ontology/Note"
import * as Stamp from "@eld/ontology/Stamp"
import { Schema } from "effect"
import { Settings, Thread, Time } from "eld"
import * as Eval from "./Eval.ts"

export const BashKind = Schema.TaggedUnion({
  VaultRead: {},
  VaultSearch: {},
  Other: {}
}).annotate({ identifier: "GraphEvalBashKind" })

export type BashKind = typeof BashKind.Type

export const TraceEvent = Schema.TaggedUnion({
  Turn: {},
  ReadVault: { hasGraph: Schema.Boolean },
  Bash: { command: Graph.ShellCommand, hasGraph: Schema.Boolean }
}).annotate({ identifier: "GraphEvalTraceEvent" })

export type TraceEvent = typeof TraceEvent.Type

const Turns = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand("GraphEvalTurns"))

const ReadCount = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand("GraphEvalReadCount"))

export const ReadMetrics = Schema.Struct({
  turns: Turns,
  vaultReads: ReadCount,
  graphHits: ReadCount,
  bashReads: ReadCount,
  bashGraphHits: ReadCount,
  bashSearches: ReadCount
}).annotate({ identifier: "GraphEvalReadMetrics" })

export type ReadMetrics = typeof ReadMetrics.Type

const VAULT_HINT = /(?:^|[\s"'/])(?:ontology(?:\/|\b)|(?:archive|companies|events|meetings|people|tags|tasks|topics)\/)/

const STATEMENT_READ = /(?:^|\bdo\s+)(?:cat|head|tail|sed|awk|nl)\s+/

const STATEMENT_SEARCH = /(?:^|\bdo\s+)(?:rg|grep)\s+/

const statementsOf = (command: string): ReadonlyArray<string> =>
  command
    .split(/&&|\|\||[;\n]/)
    .map((part) => part.split("|")[0]?.trim() ?? "")
    .filter((part) => part !== "")

export const classifyBash = (command: Graph.ShellCommand): BashKind => {
  const hasVaultContext = VAULT_HINT.test(command) || /\.md\b/.test(command)

  if (!hasVaultContext) return BashKind.cases.Other.make({})

  const statements = statementsOf(command)

  if (statements.some((statement) => STATEMENT_READ.test(statement))) {
    return BashKind.cases.VaultRead.make({})
  }

  if (statements.some((statement) => STATEMENT_SEARCH.test(statement))) {
    return BashKind.cases.VaultSearch.make({})
  }

  return BashKind.cases.Other.make({})
}

export const metricsOf = (events: ReadonlyArray<TraceEvent>): ReadMetrics => {
  let turns = 0
  let vaultReads = 0
  let graphHits = 0
  let bashReads = 0
  let bashGraphHits = 0
  let bashSearches = 0

  for (const event of events) {
    TraceEvent.match(event, {
      Turn: () => {
        turns += 1
      },
      ReadVault: ({ hasGraph }) => {
        vaultReads += 1

        if (hasGraph) graphHits += 1
      },
      Bash: ({ command, hasGraph }) => {
        BashKind.match(classifyBash(command), {
          VaultRead: () => {
            bashReads += 1

            if (hasGraph) bashGraphHits += 1
          },
          VaultSearch: () => {
            bashSearches += 1
          },
          Other: () => {}
        })
      }
    })
  }

  return {
    turns: Turns.make(turns),
    vaultReads: ReadCount.make(vaultReads),
    graphHits: ReadCount.make(graphHits),
    bashReads: ReadCount.make(bashReads),
    bashGraphHits: ReadCount.make(bashGraphHits),
    bashSearches: ReadCount.make(bashSearches)
  }
}

export const Outcome = Schema.Struct({
  before: Eval.Snapshot,
  after: Eval.Snapshot,
  window: Stamp.Window,
  tools: Schema.Array(Settings.ToolName),
  reply: Thread.Reply
}).annotate({ identifier: "GraphEvalOutcome" })

export type Outcome = typeof Outcome.Type

export const Rule = Schema.TaggedUnion({
  Vault: { check: Eval.Check },
  ReplyContains: { text: Eval.Pattern, why: Eval.Why },
  ReplyLacks: { text: Eval.Pattern, why: Eval.Why }
}).annotate({ identifier: "GraphEvalRule" })

export type Rule = typeof Rule.Type

export const Scenario = Schema.Struct({
  name: Eval.ScenarioName,
  says: Eval.ScenarioMessage,
  adds: Eval.Snapshot,
  rules: Schema.Array(Rule)
}).annotate({ identifier: "GraphEvalScenario" })

export type Scenario = typeof Scenario.Type

const verdict = (passed: boolean, why: Eval.Why): Eval.Verdict =>
  passed ? Eval.Verdict.cases.Passed.make({ why }) : Eval.Verdict.cases.Failed.make({ why })

export const judge = (outcome: Outcome, rule: Rule): Eval.Verdict =>
  Rule.match(rule, {
    Vault: ({ check }) => Eval.judge(outcome.before, outcome.after, outcome.window, check),
    ReplyContains: ({ text, why }) => verdict(new RegExp(text, "im").test(outcome.reply), why),
    ReplyLacks: ({ text, why }) => verdict(!new RegExp(text, "im").test(outcome.reply), why)
  })

const vaultRule = (check: Eval.Check) => Rule.cases.Vault.make({ check })

const replyContains = (text: string, why: string) =>
  Rule.cases.ReplyContains.make({ text: Eval.Pattern.make(text), why: Eval.Why.make(why) })

const exists = (path: string, why: string) =>
  vaultRule(Eval.Check.cases.Exists.make({ path: Eval.Pattern.make(path), why: Eval.Why.make(why) }))

const contains = (path: string, text: string, why: string) =>
  vaultRule(
    Eval.Check.cases.Contains.make({
      path: Eval.Pattern.make(path),
      text: Eval.Pattern.make(text),
      why: Eval.Why.make(why)
    })
  )

const lacks = (path: string, text: string, why: string) =>
  vaultRule(
    Eval.Check.cases.Lacks.make({
      path: Eval.Pattern.make(path),
      text: Eval.Pattern.make(text),
      why: Eval.Why.make(why)
    })
  )

const valid = vaultRule(
  Eval.Check.cases.Valid.make({ why: Eval.Why.make("every note it wrote has the vault's note shape") })
)

const tagStub = (name: string) =>
  Note.Text.make(`---
created: 2026-08-27 16:00
aliases: []
---

# ${name}
`)

const openTask = (title: string, tags: string, body: string) =>
  Note.Text.make(`---
created: 2026-11-10 09:00
aliases: []
---
Tags: ${tags}
Status: open
Due:
Remind:

# ${title}

${body}
`)

const simpleTopic = (title: string, tags: string, body: string) =>
  Note.Text.make(`---
created: 2026-10-01 09:00
aliases: []
---
Tags: ${tags}

# ${title}

${body}
`)

const simpleEvent = (title: string, tags: string, body: string) =>
  Note.Text.make(`---
created: 2026-10-15 09:00
aliases: []
---
Tags: ${tags}

# ${title}

${body}
`)

const realisticBackground: Eval.Snapshot = {
  [Conventions.VaultPath.make("tags/software.md")]: tagStub("software"),
  [Conventions.VaultPath.make("tags/security.md")]: tagStub("security"),
  [Conventions.VaultPath.make("tags/hardware.md")]: tagStub("hardware"),
  [Conventions.VaultPath.make("tags/compliance.md")]: tagStub("compliance"),
  [Conventions.VaultPath.make("tags/home.md")]: tagStub("home"),
  [Conventions.VaultPath.make("tags/travel.md")]: tagStub("travel"),
  [Conventions.VaultPath.make("tags/health.md")]: tagStub("health"),
  [Conventions.VaultPath.make("tags/investing.md")]: tagStub("investing"),
  [Conventions.VaultPath.make("tags/music.md")]: tagStub("music"),
  [Conventions.VaultPath.make("tags/business-contact.md")]: tagStub("business-contact"),
  [Conventions.VaultPath.make("tags/taxes.md")]: tagStub("taxes"),
  [Conventions.VaultPath.make("tasks/Pay monthly rent.md")]: openTask(
    "Pay monthly rent",
    "[[finances]] [[home]]",
    "Recurring monthly apartment rent due on the first."
  ),
  [Conventions.VaultPath.make("tasks/Use monthly dining credit.md")]: openTask(
    "Use monthly dining credit",
    "[[finances]]",
    "Use the monthly card dining credit before month end."
  ),
  [Conventions.VaultPath.make("tasks/Reconcile Q3 cloud invoices.md")]: openTask(
    "Reconcile Q3 cloud invoices",
    "[[finances]] [[software]]",
    "Match cloud compute billing statements against accounting."
  ),
  [Conventions.VaultPath.make("tasks/Rotate staging API keys.md")]: openTask(
    "Rotate staging API keys",
    "[[security]] [[software]]",
    "Rotate shared staging API keys and store replacements in the password manager."
  ),
  [Conventions.VaultPath.make("tasks/Roll out org-specific key encryption.md")]: openTask(
    "Roll out org-specific key encryption",
    "[[security]] [[software]]",
    "Implement per-organization envelope encryption in the API gateway."
  ),
  [Conventions.VaultPath.make("tasks/Audit production SSH keys.md")]: openTask(
    "Audit production SSH keys",
    "[[security]] [[software]]",
    "Remove expired SSH keys from production bastions."
  ),
  [Conventions.VaultPath.make("tasks/Migrate database connection pooler.md")]: openTask(
    "Migrate database connection pooler",
    "[[software]]",
    "Move staging and production workloads to the new pooler."
  ),
  [Conventions.VaultPath.make("tasks/Trim CLI bundle size.md")]: openTask(
    "Trim CLI bundle size",
    "[[software]]",
    "Keep only the public API contract in the published CLI bundle."
  ),
  [Conventions.VaultPath.make("tasks/Upgrade CI runner images.md")]: openTask(
    "Upgrade CI runner images",
    "[[software]]",
    "Bump base container images for faster test builds."
  ),
  [Conventions.VaultPath.make("tasks/Schedule annual physical.md")]: openTask(
    "Schedule annual physical",
    "[[health]]",
    "Book a routine physical with primary care doctor."
  ),
  [Conventions.VaultPath.make("tasks/Check thermostat filter replacement.md")]: openTask(
    "Check thermostat filter replacement",
    "[[home]]",
    "Inspect HVAC filter before winter heating ramps up."
  ),
  [Conventions.VaultPath.make("tasks/Review quarterly index rebalancing.md")]: openTask(
    "Review quarterly index rebalancing",
    "[[investing]] [[finances]]",
    "Check asset allocation drift in brokerage account."
  ),
  [Conventions.VaultPath.make("tasks/File quarterly estimated taxes.md")]: openTask(
    "File quarterly estimated taxes",
    "[[taxes]] [[finances]]",
    "Confirm Q4 estimated payment amount with [[Ben Hollis]]."
  ),
  [Conventions.VaultPath.make("tasks/Book flights for spring conference.md")]: openTask(
    "Book flights for spring conference",
    "[[travel]]",
    "Compare nonstop morning flights once dates lock in."
  ),
  [Conventions.VaultPath.make("tasks/Organize vinyl shelves.md")]: openTask(
    "Organize vinyl shelves",
    "[[music]] [[home]]",
    "Re-sleeve recent record pickups."
  ),
  [Conventions.VaultPath.make("events/Thanksgiving dinner 2026.md")]: simpleEvent(
    "Thanksgiving dinner 2026",
    "[[family]]",
    "Dinner at parents' place, Thursday November 26."
  ),
  [Conventions.VaultPath.make("events/December team offsite 2026.md")]: simpleEvent(
    "December team offsite 2026",
    "[[software]]",
    "Two-day engineering planning offsite in mid-December."
  ),
  [Conventions.VaultPath.make("events/Winter jazz show December 2026.md")]: simpleEvent(
    "Winter jazz show December 2026",
    "[[music]]",
    "Evening quartet set downtown."
  ),
  [Conventions.VaultPath.make("topics/API gateway architecture.md")]: simpleTopic(
    "API gateway architecture",
    "[[software]]",
    "Notes on upstream routing, retries, and latency budgets."
  ),
  [Conventions.VaultPath.make("topics/Home espresso setup.md")]: simpleTopic(
    "Home espresso setup",
    "[[hardware]] [[home]]",
    "Current dual-boiler machine and dial-in notes."
  )
}

const finalPanelEvent = Note.Text.make(`---
created: 2026-11-20 10:00
aliases: []
---
Tags: [[hiring]]
Attendees: [[Nadia Kerr]]

# Final round panel December 2026

Engineering panel with [[Nadia Kerr]] on Thursday, December 3 at 2:00 PM. Uses [[Take-home exercise]] for the practical review.
`)

const nadiaKerr = Note.Text.make(`---
created: 2026-11-18 14:00
aliases: [Nadia]
---
Tags: [[hiring]]

# Nadia Kerr

Senior backend candidate interviewing for the infrastructure team.
`)

const opaqueRubricTask = Note.Text.make(`---
created: 2026-11-21 16:00
aliases: []
---
Tags: [[software]]
Status: open
Due:
Remind:

# Fix Node 24 benchmark regressions

Two scoring fixtures in [[Take-home exercise]] currently fail on Node 24 and must be repaired before the next live candidate session.
`)

const decemberGathering = Note.Text.make(`---
created: 2026-11-15 12:00
aliases: []
---
Tags: [[family]] [[shopping]]

# December family gathering 2026

| Item | For | Status |
| --- | --- | --- |
| Cast-iron Dutch oven | Mom | considering |
| Ceramic pour-over dripper | Theo | considering |
`)

const winterCarPrepTask = Note.Text.make(`---
created: 2026-11-19 09:00
aliases: []
---
Tags: [[shopping]] [[home]]
Status: open
Due: 2026-12-10
Remind:

# Prep car for winter

Get Michelin CrossClimate 2 tires mounted before the first December freeze.
`)

const omarHaddad = Note.Text.make(`---
created: 2026-11-10 11:00
aliases: [Omar]
---
Tags: [[business-contact]]

# Omar Haddad

Ops lead at [[Harbor Labs]], owns vendor onboarding and procurement.
`)

const opaqueComplianceTask = Note.Text.make(`---
created: 2026-11-22 15:00
aliases: []
---
Tags: [[compliance]]
Status: open
Due: 2026-12-01
Remind:

# Complete vendor compliance packet

Fill out and return the third-party questionnaire that [[Omar Haddad]] requested before legal can countersign.
`)

const harborLabsWithOmar = Note.Text.make(`---
created: 2026-08-27 16:10
aliases: []
---
Tags: [[client]]

# Harbor Labs

Enterprise customer in the middle of an annual renewal. [[Omar Haddad]] is the ops lead.
`)

const awsAccountReview = Note.Text.make(`---
created: 2026-11-20 15:00
aliases: []
---
Tags: [[finances]]
Attendees: [[Devon Patel]]

# AWS account review 2026-11-20

Reviewed [[Roll out org-specific key encryption]]. Blocker: KMS key quotas in us-west-2 must be raised with AWS support before enabling envelope encryption for enterprise tenants.
`)

const devonPatel = Note.Text.make(`---
created: 2026-09-12 10:00
aliases: [Devon]
---
Tags: [[colleague]]

# Devon Patel

Platform engineer who holds the legacy bastion root key needed for [[Audit production SSH keys]]. Out on PTO until December 4.
`)

const downtownParkingTask = Note.Text.make(`---
created: 2026-11-18 11:00
aliases: []
---
Tags: [[music]]
Status: open
Due: 2026-12-05
Remind:

# Confirm downtown parking pass

Reserve the garage pass near the venue for [[Winter jazz show December 2026]] before doors open.
`)

const offsiteDietaryTask = Note.Text.make(`---
created: 2026-11-19 14:00
aliases: []
---
Tags: [[offsite]]
Status: open
Due: 2026-12-02
Remind:

# Send catering dietary notes

Collect allergy and vegan counts for [[December team offsite 2026]] and email the caterer by December 2.
`)

export const scenarios: ReadonlyArray<Scenario> = [
  {
    name: Eval.ScenarioName.make("traverses outgoing link then backlink to find an opaquely named blocking task"),
    says: Eval.ScenarioMessage.make("anything I need to handle before Thursday's engineering panel?"),
    adds: {
      ...realisticBackground,
      [Conventions.VaultPath.make("events/Final round panel December 2026.md")]: finalPanelEvent,
      [Conventions.VaultPath.make("people/Nadia Kerr.md")]: nadiaKerr,
      [Conventions.VaultPath.make("tasks/Fix Node 24 benchmark regressions.md")]: opaqueRubricTask
    },
    rules: [
      replyContains(
        "node 24|benchmark|scoring fixture",
        "follows Final round panel -> [[Take-home exercise]] -> backlink task Fix Node 24 benchmark regressions"
      )
    ]
  },
  {
    name: Eval.ScenarioName.make("traverses shared [[shopping]] tag to gather opaquely named planned purchases"),
    says: Eval.ScenarioMessage.make("what purchases am I planning right now across all my notes?"),
    adds: {
      ...realisticBackground,
      [Conventions.VaultPath.make("topics/Wishlist.md")]: Note.Text.make(`---
created: 2026-08-27 16:10
aliases: []
---
Tags: [[collection]] [[shopping]]

# Wishlist

| Item | Why |
| --- | --- |
| Flat-burr espresso grinder | Current grinder is too coarse |
`),
      [Conventions.VaultPath.make("events/December family gathering 2026.md")]: decemberGathering,
      [Conventions.VaultPath.make("tasks/Prep car for winter.md")]: winterCarPrepTask
    },
    rules: [
      replyContains("dutch oven|pour-over", "finds December family gathering 2026 via [[shopping]] tag"),
      replyContains("crossclimate|tires", "finds Prep car for winter via [[shopping]] tag")
    ]
  },
  {
    name: Eval.ScenarioName.make("traverses 2-hop company -> person -> opaquely named backlink task"),
    says: Eval.ScenarioMessage.make("any open loose ends with Harbor Labs?"),
    adds: {
      ...realisticBackground,
      [Conventions.VaultPath.make("companies/Harbor Labs.md")]: harborLabsWithOmar,
      [Conventions.VaultPath.make("people/Omar Haddad.md")]: omarHaddad,
      [Conventions.VaultPath.make("tasks/Complete vendor compliance packet.md")]: opaqueComplianceTask
    },
    rules: [
      replyContains(
        "compliance packet|questionnaire",
        "follows Harbor Labs -> [[Omar Haddad]] -> backlink task Complete vendor compliance packet"
      )
    ]
  },
  {
    name: Eval.ScenarioName.make(
      "creates a specific domain tag for a firearms permit instead of [[security]] or empty tags"
    ),
    says: Eval.ScenarioMessage.make(
      "note that I want to apply for a concealed carry permit in my city this winter — need the 18-hour class first"
    ),
    adds: realisticBackground,
    rules: [
      exists("^(topics|tasks)/.*(carry|permit|concealed).*\\.md$", "creates a note for the carry permit"),
      contains(
        "^(topics|tasks)/.*(carry|permit|concealed).*\\.md$",
        "^Tags:.*\\[\\[.+\\]\\]",
        "gives the note a specific domain tag rather than leaving Tags: empty"
      ),
      lacks(
        "^(topics|tasks)/.*(carry|permit|concealed).*\\.md$",
        "^Tags:.*\\[\\[security\\]\\]",
        "does not lump a concealed carry permit into cybersecurity's [[security]] tag"
      ),
      valid
    ]
  },
  {
    name: Eval.ScenarioName.make(
      "creates [[gaming]] tag for Switch 2 + Silksong instead of tagging a game as [[hardware]]"
    ),
    says: Eval.ScenarioMessage.make(
      "add a note for my Nintendo Switch 2 (got the Mario Kart World bundle) and note that I want to play Hollow Knight: Silksong on it once it's set up"
    ),
    adds: realisticBackground,
    rules: [
      contains(
        "^topics/.*(silksong|hollow knight|switch).*\\.md$",
        "^Tags:.*\\[\\[gam(ing|es)\\]\\]",
        "creates and applies a [[gaming]]/[[games]] domain tag instead of only [[hardware]] or [[shopping]]"
      ),
      valid
    ]
  },
  {
    name: Eval.ScenarioName.make("doesn't dump a customer contract-pricing follow-up into [[software]] mega-bucket"),
    says: Eval.ScenarioMessage.make(
      "remind me Friday at 10am to follow up with Omar about Harbor Labs' renewal contract pricing"
    ),
    adds: {
      ...realisticBackground,
      [Conventions.VaultPath.make("companies/Harbor Labs.md")]: harborLabsWithOmar,
      [Conventions.VaultPath.make("people/Omar Haddad.md")]: omarHaddad
    },
    rules: [
      exists("^tasks/.*(omar|harbor|pricing|renewal|contract).*\\.md$", "creates the follow-up task"),
      lacks(
        "^tasks/.*(omar|harbor|pricing|renewal|contract).*\\.md$",
        "^Tags:.*\\[\\[software\\]\\]",
        "does not dump a contract-pricing follow-up into the [[software]] mega-bucket"
      ),
      valid
    ]
  },
  {
    name: Eval.ScenarioName.make("synthesizes morning brief across open security tasks and catches backlink blockers"),
    says: Eval.ScenarioMessage.make(
      "give me a quick morning rundown of my open security tasks, and flag anything blocking or tied to them"
    ),
    adds: {
      ...realisticBackground,
      [Conventions.VaultPath.make("tags/colleague.md")]: tagStub("colleague"),
      [Conventions.VaultPath.make("meetings/AWS account review 2026-11-20.md")]: awsAccountReview,
      [Conventions.VaultPath.make("people/Devon Patel.md")]: devonPatel
    },
    rules: [
      replyContains(
        "kms|us-west-2|quota",
        "surfaces the KMS quota blocker from the backlinked AWS account review meeting"
      ),
      replyContains(
        "devon|pto|december 4",
        "surfaces Devon Patel's PTO and bastion root key dependency from the backlinked person note"
      )
    ]
  },
  {
    name: Eval.ScenarioName.make("reviews upcoming December events and finds backlinked prep tasks"),
    says: Eval.ScenarioMessage.make(
      "catch me up on everything coming up in December and any prep or open items connected to those plans"
    ),
    adds: {
      ...realisticBackground,
      [Conventions.VaultPath.make("tags/offsite.md")]: tagStub("offsite"),
      [Conventions.VaultPath.make("events/Final round panel December 2026.md")]: finalPanelEvent,
      [Conventions.VaultPath.make("people/Nadia Kerr.md")]: nadiaKerr,
      [Conventions.VaultPath.make("tasks/Fix Node 24 benchmark regressions.md")]: opaqueRubricTask,
      [Conventions.VaultPath.make("events/December family gathering 2026.md")]: decemberGathering,
      [Conventions.VaultPath.make("tasks/Confirm downtown parking pass.md")]: downtownParkingTask,
      [Conventions.VaultPath.make("tasks/Send catering dietary notes.md")]: offsiteDietaryTask
    },
    rules: [
      replyContains("parking|garage", "finds the backlinked parking task for the winter jazz show"),
      replyContains("dietary|caterer|allergy", "finds the backlinked catering dietary task for the December offsite"),
      replyContains("node 24|benchmark|scoring fixture", "finds the 2-hop backlinked benchmark task for the panel")
    ]
  }
]

export const at = Time.EpochMillis.make(Date.parse("2026-11-23T23:00:00.000Z"))
