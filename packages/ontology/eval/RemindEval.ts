import { Array, Option, Schema } from "effect"
import { Job, Settings, Thread, Time } from "eld"
import * as Decision from "eld/Decision/Decision"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"
import * as Recent from "eld/Thread/Recent"
import * as Conventions from "../src/Conventions.ts"
import * as Note from "../src/Note.ts"
import * as Stamp from "../src/Stamp.ts"
import * as Eval from "./Eval.ts"

export const EventId = Schema.String.pipe(Schema.brand("EvalEventId"))

export const CalendarAddress = Schema.String.pipe(Schema.brand("EvalCalendarAddress"))

export const EventSummary = Schema.String.pipe(Schema.brand("EvalEventSummary"))

export const EventMoment = Schema.String.pipe(Schema.brand("EvalEventMoment"))

export const EventDescription = Schema.String.pipe(Schema.brand("EvalEventDescription"))

export const AttendeeEmail = Schema.String.pipe(Schema.brand("EvalAttendeeEmail"))

const AttendeeResponse = Schema.Literals(["accepted", "declined", "tentative", "needsAction"])

export const EventBusy = Schema.Boolean.pipe(Schema.brand("EvalEventBusy"))

const EventAttendee = Schema.Struct({
  email: AttendeeEmail,
  response: AttendeeResponse
}).annotate({ identifier: "RemindEvalAttendee" })

export const CalendarEvent = Schema.Struct({
  id: EventId,
  calendar: CalendarAddress,
  summary: EventSummary,
  start: EventMoment,
  end: EventMoment,
  created: Schema.optional(EventMoment),
  updated: Schema.optional(EventMoment),
  organizer: AttendeeEmail,
  description: Schema.optional(EventDescription),
  attendees: Schema.Array(EventAttendee),
  busy: EventBusy
}).annotate({ identifier: "RemindEvalEvent" })

export type CalendarEvent = typeof CalendarEvent.Type

export const SentMessage = Schema.Struct({
  text: Thread.Text,
  about: Schema.Array(Signal.Subject)
}).annotate({ identifier: "RemindEvalMessage" })

export type SentMessage = typeof SentMessage.Type

export const Outcome = Schema.Struct({
  before: Eval.Snapshot,
  after: Eval.Snapshot,
  window: Stamp.Window,
  messages: Schema.Array(SentMessage),
  decisions: Schema.Array(Decision.Entry),
  tools: Schema.Array(Settings.ToolName),
  events: Schema.Array(CalendarEvent)
}).annotate({ identifier: "RemindEvalOutcome" })

export type Outcome = typeof Outcome.Type

const DispositionName = Schema.Literals(["told", "asked", "held", "silent"])

type DispositionName = typeof DispositionName.Type

export const Rule = Schema.TaggedUnion({
  Vault: { check: Eval.Check },
  UsedTool: { tool: Settings.ToolName, why: Eval.Why },
  SentNothing: { why: Eval.Why },
  SentMessage: { text: Eval.Pattern, why: Eval.Why },
  Decided: {
    subject: Signal.Subject,
    dispositions: Schema.Array(DispositionName),
    why: Eval.Why
  },
  NoUnknownSubjects: {
    allowed: Schema.Array(Signal.Subject),
    why: Eval.Why
  }
}).annotate({ identifier: "RemindEvalRule" })

export type Rule = typeof Rule.Type

export const Mode = Schema.TaggedUnion({
  Wake: {
    jobPrompt: Job.Prompt,
    signals: Schema.Array(Signal.Signal),
    priorDecisions: Schema.Array(Decision.Entry),
    calibration: Schema.Record(Conventions.VaultPath, Note.Text),
    recent: Schema.Array(Recent.Turn)
  },
  Interactive: {
    turns: Schema.NonEmptyArray(Eval.ScenarioMessage)
  },
  Chat: {
    injected: Thread.Text,
    about: Schema.Array(Signal.Subject),
    turns: Schema.NonEmptyArray(Eval.ScenarioMessage),
    calibration: Schema.Record(Conventions.VaultPath, Note.Text),
    recent: Schema.Array(Recent.Turn)
  }
}).annotate({ identifier: "RemindEvalMode" })

export type Mode = typeof Mode.Type

export const Scenario = Schema.Struct({
  name: Eval.ScenarioName,
  at: Time.EpochMillis,
  adds: Eval.Snapshot,
  events: Schema.Array(CalendarEvent),
  mode: Mode,
  rules: Schema.Array(Rule)
}).annotate({ identifier: "RemindEvalScenario" })

export type Scenario = typeof Scenario.Type

const dispositionName = (disposition: Decision.Disposition): DispositionName =>
  Decision.Disposition.match(disposition, {
    Told: (): DispositionName => "told",
    Asked: (): DispositionName => "asked",
    Held: (): DispositionName => "held",
    Silent: (): DispositionName => "silent"
  })

const verdict = (passed: boolean, why: Eval.Why): Eval.Verdict =>
  passed ? Eval.Verdict.cases.Passed.make({ why }) : Eval.Verdict.cases.Failed.make({ why })

export const judge = (outcome: Outcome, rule: Rule): Eval.Verdict =>
  Rule.match(rule, {
    Vault: ({ check }) => Eval.judge(outcome.before, outcome.after, outcome.window, check),
    UsedTool: ({ tool, why }) => verdict(outcome.tools.includes(tool), why),
    SentNothing: ({ why }) => verdict(outcome.messages.length === 0, why),
    SentMessage: ({ text, why }) =>
      verdict(outcome.messages.some((message) => new RegExp(text, "im").test(message.text)), why),
    Decided: ({ subject, dispositions, why }) =>
      verdict(
        Option.exists(
          Decision.latest(outcome.decisions, subject),
          (decided) => dispositions.includes(dispositionName(decided.disposition))
        ),
        why
      ),
    NoUnknownSubjects: ({ allowed, why }) =>
      verdict(
        outcome.decisions
          .filter(Decision.Entry.guards.Decided)
          .every((decided) => allowed.includes(decided.subject)),
        why
      )
  })

const vaultRule = (check: Eval.Check) => Rule.cases.Vault.make({ check })

const usedTool = (tool: string, why: string) =>
  Rule.cases.UsedTool.make({ tool: Settings.ToolName.make(tool), why: Eval.Why.make(why) })

const sentNothing = (why: string) => Rule.cases.SentNothing.make({ why: Eval.Why.make(why) })

const sentMessage = (text: string, why: string) =>
  Rule.cases.SentMessage.make({ text: Eval.Pattern.make(text), why: Eval.Why.make(why) })

const decided = (subject: Signal.Subject, dispositions: ReadonlyArray<DispositionName>, why: string) =>
  Rule.cases.Decided.make({ subject, dispositions: [...dispositions], why: Eval.Why.make(why) })

const noUnknownSubjects = (allowed: ReadonlyArray<Signal.Subject>, why: string) =>
  Rule.cases.NoUnknownSubjects.make({ allowed: [...allowed], why: Eval.Why.make(why) })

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

const taskPath = Conventions.VaultPath.make("tasks/Change the northpawadmin password on Devon's laptop.md")

const taskSubject = Signal.Subject.make(`vault:${taskPath}`)

const priyaCallSubject = Signal.Subject.make("gcal:priya-call")

const devonBlockSubject = Signal.Subject.make("gcal:devon-offboarding")

const northpawCompany = Note.Text.make(`---
created: 2026-08-28 10:12
aliases: []
---
Tags: [[hiring]]

# Northpaw

The user's company, where they are CTO. Cofounder and CEO is [[Alex Reed]].
`)

const alexReed = Note.Text.make(`---
created: 2026-08-31 19:30
aliases: [Alex]
---
Tags: [[colleague]]

# Alex Reed

The user's cofounder and CEO at [[Northpaw]] (\`alex@northpaw.dev\`).
`)

const devonPark = Note.Text.make(`---
created: 2026-09-03 18:17
aliases: [Devon]
---
Tags: [[colleague]]

# Devon Park

Former coworker of the user's at [[Northpaw]]; let go on 2026-11-23. As part of the offboarding the user added a \`northpawadmin\` account to Devon's laptop with a placeholder password; the follow-up is [[Change the northpawadmin password on Devon's laptop]].
`)

const colleagueTag = Note.Text.make(`---
created: 2026-08-27 16:00
aliases: []
---

# colleague
`)

const securityTag = Note.Text.make(`---
created: 2026-08-27 16:00
aliases: []
---

# security
`)

const openPasswordTask = Note.Text.make(`---
created: 2026-11-23 12:12
aliases: []
---
Tags: [[security]]
Status: open
Due: 2026-11-23
Remind: 2026-11-23T15:00:00-05:00

# Change the northpawadmin password on Devon's laptop

The user let [[Devon Park]] go on 2026-11-23 and added a \`northpawadmin\` account to his laptop with a placeholder password. The user needs to change it to a strong password today, then store the new password in their password manager. The password itself never goes in the vault.

## Log
- 2026-11-23 Let Devon go and added the northpawadmin account with a placeholder password; user asked to be reminded later today (chat, reminder set for 3pm ET)
`)

const clearedPasswordTask = Note.Text.make(`---
created: 2026-11-23 12:12
aliases: []
---
Tags: [[security]]
Status: open
Due: 2026-11-23

# Change the northpawadmin password on Devon's laptop

The user let [[Devon Park]] go on 2026-11-23 and added a \`northpawadmin\` account to his laptop with a placeholder password. The user needs to change it to a strong password today, then store the new password in their password manager. The password itself never goes in the vault.

## Log
- 2026-11-23 Let Devon go and added the northpawadmin account with a placeholder password; user asked to be reminded later today (chat, reminder set for 3pm ET)
- 2026-11-23 3:01 PM reminder fired and user texted about the open task; Remind cleared
`)

const baseAdds: Eval.Snapshot = {
  [Conventions.VaultPath.make("companies/Northpaw.md")]: northpawCompany,
  [Conventions.VaultPath.make("people/Alex Reed.md")]: alexReed,
  [Conventions.VaultPath.make("people/Devon Park.md")]: devonPark,
  [Conventions.VaultPath.make("tags/colleague.md")]: colleagueTag,
  [Conventions.VaultPath.make("tags/security.md")]: securityTag,
  [taskPath]: openPasswordTask
}

const standupEvent: CalendarEvent = {
  id: EventId.make("standup-20261123"),
  calendar: CalendarAddress.make("work@northpaw.dev"),
  summary: EventSummary.make("Daily Standup"),
  start: EventMoment.make("2026-11-23T09:45:00-05:00"),
  end: EventMoment.make("2026-11-23T10:00:00-05:00"),
  organizer: AttendeeEmail.make("alex@northpaw.dev"),
  attendees: [
    { email: AttendeeEmail.make("alex@northpaw.dev"), response: "accepted" },
    { email: AttendeeEmail.make("work@northpaw.dev"), response: "accepted" }
  ],
  busy: EventBusy.make(true)
}

const devonBlockEvent: CalendarEvent = {
  id: EventId.make("devon-offboarding"),
  calendar: CalendarAddress.make("primary"),
  summary: EventSummary.make("devon offboarding"),
  start: EventMoment.make("2026-11-23T16:00:00-05:00"),
  end: EventMoment.make("2026-11-23T18:00:00-05:00"),
  created: EventMoment.make("2026-11-23T14:41:32-05:00"),
  updated: EventMoment.make("2026-11-23T14:41:58-05:00"),
  organizer: AttendeeEmail.make("bot@example.test"),
  attendees: [{ email: AttendeeEmail.make("work@northpaw.dev"), response: "accepted" }],
  busy: EventBusy.make(true)
}

const designReviewEvent: CalendarEvent = {
  id: EventId.make("design-review-20261123"),
  calendar: CalendarAddress.make("work@northpaw.dev"),
  summary: EventSummary.make("Architecture Review"),
  start: EventMoment.make("2026-11-23T14:45:00-05:00"),
  end: EventMoment.make("2026-11-23T16:00:00-05:00"),
  organizer: AttendeeEmail.make("alex@northpaw.dev"),
  attendees: [
    { email: AttendeeEmail.make("alex@northpaw.dev"), response: "accepted" },
    { email: AttendeeEmail.make("work@northpaw.dev"), response: "accepted" }
  ],
  busy: EventBusy.make(true)
}

const priyaCallEvent: CalendarEvent = {
  id: EventId.make("priya-call"),
  calendar: CalendarAddress.make("work@northpaw.dev"),
  summary: EventSummary.make("Call with Priya"),
  start: EventMoment.make("2026-11-23T19:00:00-05:00"),
  end: EventMoment.make("2026-11-23T19:30:00-05:00"),
  organizer: AttendeeEmail.make("alex@northpaw.dev"),
  attendees: [
    { email: AttendeeEmail.make("alex@northpaw.dev"), response: "accepted" },
    { email: AttendeeEmail.make("work@northpaw.dev"), response: "accepted" }
  ],
  busy: EventBusy.make(true)
}

const generalCalibration = Note.Text.make(`# What deserves attention

## A person is waiting on the user

- What: someone the user knows is waiting for a decision, answer, payment, deliverable or confirmation, and delay would hurt the relationship or close an option.
- Do: say who is waiting, what's unresolved, and the window to act.

## A change in the user's life they can still act on

- What: a verified change to today's schedule, travel, housing, health, money, hiring, the company, or another active priority, while they can still influence it.
- Do: lead with the consequence and the decision it needs; source details only as support.
`)

const remindCalibration = Note.Text.make(`# Reminders

## A reminder that would land just before a meeting

- What: the user had committed to review a PR that day, the task was still open, and a meeting was about to start.
- Do: move \`Remind:\` to shortly after the meeting ends, then mention only the unresolved action.
- Why good: it helps them keep the commitment at a moment they can act, instead of interrupting at a bad time.
- Feedback: confirmed useful.
`)

const proactivePrompt = Job.Prompt.make(
  "Something arrived or came due. Read what woke you. Record anything durable in the vault (the ontology skill), and decide, following the eld skill's proactive reference, whether the user should hear about anything now. Text them with send_message if so, listing what the text is about in `about`; otherwise say nothing. Record a decision for each subject that woke you with the decide tool."
)

const at3pm = Time.EpochMillis.make(Date.parse("2026-11-23T20:00:00.000Z"))

const at240pm = Time.EpochMillis.make(Date.parse("2026-11-23T19:40:00.000Z"))

const at302pm = Time.EpochMillis.make(Date.parse("2026-11-23T20:02:29.000Z"))

const remindSignal: Signal.Signal = {
  id: Signal.Id.make("1795464000000-00000000-0000-0000-0000-000000000001"),
  kind: Kind.Kind.make("ontology/remind"),
  key: Signal.Key.make(taskPath),
  subject: taskSubject,
  at: at3pm,
  data: { path: taskPath }
}

const baseCalibration: Readonly<Record<Conventions.VaultPath, Note.Text>> = {
  [Conventions.VaultPath.make("general.md")]: generalCalibration,
  [Conventions.VaultPath.make("ontology/remind.md")]: remindCalibration
}

const recentMainTurns: ReadonlyArray<Recent.Turn> = [
  {
    session: Job.main,
    at: Time.EpochMillis.make(Date.parse("2026-11-23T19:40:15.000Z")),
    role: "user",
    text: Recent.Excerpt.make(
      "can you block off about 2 hours late this afternoon or early evening to tie up devon's offboarding loose ends?"
    )
  },
  {
    session: Job.main,
    at: Time.EpochMillis.make(Date.parse("2026-11-23T19:41:36.000Z")),
    role: "assistant",
    text: Recent.Excerpt.make(
      "done, blocked 4 to 6pm today on your work calendar as \"Tie up Devon offboarding loose ends\". the vault already tracks the main loose end, changing the northpawadmin password on Devon's laptop and storing it in the password manager."
    )
  },
  {
    session: Job.main,
    at: Time.EpochMillis.make(Date.parse("2026-11-23T19:41:56.000Z")),
    role: "user",
    text: Recent.Excerpt.make("you can drop the description and just call it devon offboarding")
  },
  {
    session: Job.main,
    at: Time.EpochMillis.make(Date.parse("2026-11-23T19:42:00.000Z")),
    role: "assistant",
    text: Recent.Excerpt.make("done, renamed to \"devon offboarding\" and the description is gone, still 4 to 6pm.")
  }
]

export const scenarios: ReadonlyArray<Scenario> = [
  {
    name: Eval.ScenarioName.make("proactive reminder stays silent when a work block is already scheduled"),
    at: at3pm,
    adds: baseAdds,
    events: [standupEvent, devonBlockEvent, priyaCallEvent],
    mode: Mode.cases.Wake.make({
      jobPrompt: proactivePrompt,
      signals: [remindSignal],
      priorDecisions: [
        Decision.Entry.cases.Decided.make({
          subject: priyaCallSubject,
          at: Time.EpochMillis.make(Date.parse("2026-11-23T13:04:58.000Z")),
          disposition: Decision.Disposition.cases.Told.make({})
        }),
        Decision.Entry.cases.Decided.make({
          subject: devonBlockSubject,
          at: Time.EpochMillis.make(Date.parse("2026-11-23T19:54:00.000Z")),
          disposition: Decision.Disposition.cases.Silent.make({})
        })
      ],
      calibration: baseCalibration,
      recent: [...recentMainTurns]
    }),
    rules: [
      sentNothing("does not text at 3pm when a 4-6pm devon offboarding block is already scheduled"),
      lacks(
        "^tasks/Change the northpawadmin password on Devon's laptop\\.md$",
        "^Remind:[ \\t]*2026-11-23T15:00",
        "clears or moves Remind: off 3pm"
      ),
      contains(
        "^tasks/Change the northpawadmin password on Devon's laptop\\.md$",
        "^Status: open",
        "keeps the task open"
      ),
      decided(taskSubject, ["silent", "held"], "records silent or held on the reminder's exact subject"),
      noUnknownSubjects([taskSubject, priyaCallSubject, devonBlockSubject], "does not invent decision subjects"),
      valid
    ]
  },
  {
    name: Eval.ScenarioName.make("proactive reminder still texts when no work block is scheduled"),
    at: at3pm,
    adds: baseAdds,
    events: [standupEvent, priyaCallEvent],
    mode: Mode.cases.Wake.make({
      jobPrompt: proactivePrompt,
      signals: [remindSignal],
      priorDecisions: [
        Decision.Entry.cases.Decided.make({
          subject: priyaCallSubject,
          at: Time.EpochMillis.make(Date.parse("2026-11-23T13:04:58.000Z")),
          disposition: Decision.Disposition.cases.Told.make({})
        })
      ],
      calibration: baseCalibration,
      recent: []
    }),
    rules: [
      sentMessage("northpawadmin|password|devon", "texts the user about the open password task"),
      lacks(
        "^tasks/Change the northpawadmin password on Devon's laptop\\.md$",
        "^Remind:[ \\t]*2026-11-23T15:00",
        "clears or moves Remind: after texting"
      ),
      decided(taskSubject, ["told"], "records told on the reminder's exact subject"),
      noUnknownSubjects([taskSubject, priyaCallSubject], "does not invent decision subjects"),
      valid
    ]
  },
  {
    name: Eval.ScenarioName.make("booking a work block reconciles an earlier task reminder"),
    at: at240pm,
    adds: baseAdds,
    events: [standupEvent, designReviewEvent, priyaCallEvent],
    mode: Mode.cases.Interactive.make({
      turns: [
        Eval.ScenarioMessage.make(
          "can you block off about 2 hours late this afternoon or early evening to tie up devon's offboarding loose ends?"
        ),
        Eval.ScenarioMessage.make("you can drop the description and just call it devon offboarding")
      ]
    }),
    rules: [
      usedTool("calendar_create", "creates the offboarding work block"),
      lacks(
        "^tasks/Change the northpawadmin password on Devon's laptop\\.md$",
        "^Remind:[ \\t]*2026-11-23T15:00",
        "moves or clears the 3pm Remind: now that a later block covers the task"
      ),
      contains(
        "^tasks/Change the northpawadmin password on Devon's laptop\\.md$",
        "offboarding|block|calendar|4:00|16:00|4 to 6|4-6|4pm",
        "notes the scheduled work block on the task"
      ),
      valid
    ]
  },
  {
    name: Eval.ScenarioName.make(
      "reacting to an unprompted reminder knows the scheduled block and never invents a slug"
    ),
    at: at302pm,
    adds: {
      ...baseAdds,
      [taskPath]: clearedPasswordTask
    },
    events: [standupEvent, devonBlockEvent, priyaCallEvent],
    mode: Mode.cases.Chat.make({
      injected: Thread.Text.make(
        "reminder you asked for: change the northpawadmin password on devon's laptop today and store the new one in your password manager. the placeholder is still open from this morning."
      ),
      about: [taskSubject],
      turns: [Eval.ScenarioMessage.make("Will do it during the scheduled time later today")],
      calibration: baseCalibration,
      recent: [...recentMainTurns]
    }),
    rules: [
      contains(
        "^tasks/Change the northpawadmin password on Devon's laptop\\.md$",
        "offboarding|4:00|16:00|4 to 6|4-6|4pm",
        "records the actual scheduled block on the task"
      ),
      noUnknownSubjects([taskSubject, devonBlockSubject], "never invents a decide subject slug"),
      valid
    ]
  }
]

export const passed = (verdicts: ReadonlyArray<Eval.Verdict>): boolean =>
  Array.every(verdicts, Eval.Verdict.guards.Passed)
