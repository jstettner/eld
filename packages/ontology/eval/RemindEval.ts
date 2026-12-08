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
  events: Schema.Array(CalendarEvent),
  reply: Thread.Reply
}).annotate({ identifier: "RemindEvalOutcome" })

export type Outcome = typeof Outcome.Type

const DispositionName = Schema.Literals(["told", "asked", "held", "silent"])

type DispositionName = typeof DispositionName.Type

export const Rule = Schema.TaggedUnion({
  Vault: { check: Eval.Check },
  UsedTool: { tool: Settings.ToolName, why: Eval.Why },
  SentNothing: { why: Eval.Why },
  SentMessage: { text: Eval.Pattern, why: Eval.Why },
  ReplyContains: { text: Eval.Pattern, why: Eval.Why },
  ReplyLacks: { text: Eval.Pattern, why: Eval.Why },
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
    guides: Schema.optional(Schema.Record(Kind.Kind, Note.Text)),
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
    ReplyContains: ({ text, why }) => verdict(new RegExp(text, "im").test(outcome.reply), why),
    ReplyLacks: ({ text, why }) => verdict(!new RegExp(text, "im").test(outcome.reply), why),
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

const replyLacks = (text: string, why: string) =>
  Rule.cases.ReplyLacks.make({ text: Eval.Pattern.make(text), why: Eval.Why.make(why) })

const exists = (path: string, why: string) =>
  vaultRule(Eval.Check.cases.Exists.make({ path: Eval.Pattern.make(path), why: Eval.Why.make(why) }))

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

const businessContactTag = Note.Text.make(`---
created: 2026-08-27 16:00
aliases: []
---

# business-contact
`)

const softwareTag = Note.Text.make(`---
created: 2026-08-27 16:00
aliases: []
---

# software
`)

const vcTag = Note.Text.make(`---
created: 2026-08-27 16:00
aliases: []
---

# venture-capital
`)

const northpawGatewayTopic = Note.Text.make(`---
created: 2026-10-01 09:00
aliases: []
---
Tags: [[software]]

# Northpaw Gateway

[[Northpaw]]'s inference routing gateway product.
`)

const rohanMehta = Note.Text.make(`---
created: 2026-09-10 13:01
aliases: [Rohan]
---
Tags: [[business-contact]]

# Rohan Mehta

Investor at [[Crestline]] (\`rohan@crestline.example\`).
`)

const crestlineCompany = Note.Text.make(`---
created: 2026-09-10 13:01
aliases: [Crestline Ventures]
---
Tags: [[venture-capital]]

# Crestline

Venture firm whose portfolio includes [[Northpaw]]. [[Rohan Mehta]] is the contact.

## Current relationship

Jordan's trial follow-through ([[Follow through on Crestline product trial]]) is closed: Jordan said they did not care about it and asked to stop being reminded about it. Rohan's introduction to [[Liam Byrne]] is already sent. The call identifies Liam's infrastructure and model-migration work as its purpose; trial adoption is not established.
`)

const liamByrneBeforeDec2 = Note.Text.make(`---
created: 2026-11-23 11:00
aliases: []
---
Tags: [[business-contact]]

# Liam Byrne

[[Crestline]] contact introduced to Jordan and [[Alex Reed]] by [[Rohan Mehta]] on November 23, 2026; email \`liam@crestline.example\`. The email supplies his exact name and address. The same call's discussion of Liam's infrastructure and model-migration work gives the introduction its context: a possible [[Northpaw Gateway]] trial, not a confirmed customer engagement. Canonical relationship discussion: [[Crestline]]. Follow-through: [[Follow through on Crestline product trial]].
`)

const liamByrneWithDec2Log = Note.Text.make(`---
created: 2026-11-23 11:00
aliases: []
---
Tags: [[business-contact]]

# Liam Byrne

[[Crestline]] contact introduced to Jordan and [[Alex Reed]] by [[Rohan Mehta]] on November 23, 2026; email \`liam@crestline.example\`. The email supplies his exact name and address. The same call's discussion of Liam's infrastructure and model-migration work gives the introduction its context: a possible [[Northpaw Gateway]] trial, not a confirmed customer engagement. Canonical relationship discussion: [[Crestline]]. Follow-through: [[Follow through on Crestline product trial]].

## Log
- 2026-12-02 Scheduled "Jordan <> Liam" for Thu Dec 3, 11:00–11:20 AM Eastern; both Jordan and Liam accepted. (gcal:work@northpaw.dev/liam-dec3)
`)

const liamFoster = Note.Text.make(`---
created: 2026-09-15 10:00
aliases: [Liam]
---
Tags: [[friend]]

# Liam Foster

College friend of Jordan's who lives in Boston and works in industrial design.
`)

const closedCrestlineTrialTask = Note.Text.make(`---
created: 2026-11-23 11:00
aliases: []
---
Tags: [[software]]
Status: done
Due:
Remind:

# Follow through on Crestline product trial

Closed November 27: Jordan said they don't care about this follow-through and asked not to be reminded about it. The last scheduled step, a November 27, 11–11:20 AM Eastern conversation with [[Liam Byrne]] at [[Crestline]] about a possible [[Northpaw Gateway]] trial, didn't happen because Liam declined it, and it wasn't rescheduled. The separate November 23 offer to follow up with Owen isn't being pursued either.

[[Rohan Mehta]] made the introduction to Liam, who works on Crestline's infrastructure and model migration. Liam's illness-related decline of the November 24 time was superseded by the November 27 replacement, which Liam has since declined. Jordan remains the organizer; Alex is not an attendee. This is a possible trial conversation, not a product-trial agreement.

## Log
- 2026-11-23 The meeting summary assigns the Owen follow-up to Jordan after an outreach roughly three weeks earlier without a response, followed by Rohan asking for another invite.
- 2026-11-23 Liam replied to Rohan's introduction offering to meet Jordan and Alex this week. This advances the introduction to scheduling interest without establishing a booking.
- 2026-11-23 Liam accepted the November 24, 4 PM GMT (11 AM Eastern) time proposed in Jordan's reply. This advances the introduction from scheduling interest to an agreed time without establishing a calendar invitation.
- 2026-11-23 The work-calendar event establishes the invitation and 20-minute duration for November 24, 11–11:20 AM Eastern, organized by Jordan and inviting Liam.
- 2026-11-23 Reassess trial follow-through after the November 24 Liam conversation, preserving the meeting as the next opportunity to clarify a concrete trial rather than treating its booking as trial adoption.
- 2026-11-24 Liam declined today's 11–11:20 AM Eastern conversation, citing illness and asking for availability later this week. This supersedes the prior both-accepted state; no replacement is verified yet.
- 2026-11-24 The existing Liam conversation moved to November 27, 11–11:20 AM Eastern, and both Liam and Jordan now show accepted. Reassess trial follow-through after the Friday conversation rather than pursuing today's superseded scheduling action.
- 2026-11-27 Liam declined the November 27, 11–11:20 AM Eastern conversation; the event remains confirmed on Jordan's side with Liam's response now declined.
- 2026-11-27 The November 27, 11–11:20 AM Eastern event ended with Liam declined; no conversation occurred. Jordan still needs to reschedule or follow up.
- 2026-11-27 Jordan said they don't care about this follow-through and asked to stop being reminded about it; the task is closed.
`)

const liamDec3Subject = Signal.Subject.make("gcal:liam-dec3")

const liamDec3Event: CalendarEvent = {
  id: EventId.make("liam-dec3"),
  calendar: CalendarAddress.make("work@northpaw.dev"),
  summary: EventSummary.make("Jordan <> Liam"),
  start: EventMoment.make("2026-12-03T11:00:00-05:00"),
  end: EventMoment.make("2026-12-03T11:20:00-05:00"),
  created: EventMoment.make("2026-12-02T10:15:00-05:00"),
  updated: EventMoment.make("2026-12-02T10:18:00-05:00"),
  organizer: AttendeeEmail.make("work@northpaw.dev"),
  attendees: [
    { email: AttendeeEmail.make("work@northpaw.dev"), response: "accepted" },
    { email: AttendeeEmail.make("liam@crestline.example"), response: "accepted" }
  ],
  busy: EventBusy.make(true)
}

const crestlineBaseAdds: Eval.Snapshot = {
  [Conventions.VaultPath.make("companies/Northpaw.md")]: northpawCompany,
  [Conventions.VaultPath.make("companies/Crestline.md")]: crestlineCompany,
  [Conventions.VaultPath.make("people/Alex Reed.md")]: alexReed,
  [Conventions.VaultPath.make("people/Rohan Mehta.md")]: rohanMehta,
  [Conventions.VaultPath.make("people/Liam Foster.md")]: liamFoster,
  [Conventions.VaultPath.make("topics/Northpaw Gateway.md")]: northpawGatewayTopic,
  [Conventions.VaultPath.make("archive/tasks/2026/Follow through on Crestline product trial.md")]:
    closedCrestlineTrialTask,
  [Conventions.VaultPath.make("tags/business-contact.md")]: businessContactTag,
  [Conventions.VaultPath.make("tags/colleague.md")]: colleagueTag,
  [Conventions.VaultPath.make("tags/software.md")]: softwareTag,
  [Conventions.VaultPath.make("tags/venture-capital.md")]: vcTag
}

const calendarGuide = Note.Text.make(`# google/calendar

An event was created, changed or cancelled on a calendar eld watches.

- \`data.calendar\` is the calendar's address, \`data.id\` the event's, \`data.status\` \`confirmed\`, \`tentative\` or \`cancelled\`. Read it with \`calendar_get\`.
- Its subject is \`gcal:<id>\`, the same for the event's \`google/upcoming\` and \`google/ended\`.
- A change only says the calendar changed: not that a meeting happened, or that anyone agreed to it. Still update the current-state prose of the relevant person or company note when a scheduled or rescheduled meeting supersedes stale context (not only a Log bullet).
`)

const endedGuide = Note.Text.make(`# google/ended

A timed event's scheduled end passed.

- \`data\` names the event as for \`google/upcoming\`. Read it with \`calendar_get\`.
- Its subject is \`gcal:<id>\`, shared with the event's other signals.
- The end passing doesn't prove the meeting happened, who came, or what was decided. Don't record outcomes you have no evidence for.
- Reconcile what you can: bring the current-state prose on the relevant person or company notes up to date with the scheduled meeting (noting that its outcome isn't recorded yet when you have no evidence), close or update preparation tasks that are now moot, and move reminders waiting on this event. Change a task's status only on evidence.
- A short "that's done" text is worth it only when the event resolved something you were actively tracking for them. Otherwise stay silent.
`)

const atDec2Morning = Time.EpochMillis.make(Date.parse("2026-12-02T15:20:00.000Z"))

const atDec3Ended = Time.EpochMillis.make(Date.parse("2026-12-03T16:20:00.000Z"))

const atDec7Evening = Time.EpochMillis.make(Date.parse("2026-12-07T23:50:00.000Z"))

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
  },
  {
    name: Eval.ScenarioName.make(
      "reminder request notices a scheduled meeting once the older closed task is archived"
    ),
    at: atDec7Evening,
    adds: {
      ...crestlineBaseAdds,
      [Conventions.VaultPath.make("people/Liam Byrne.md")]: liamByrneWithDec2Log
    },
    events: [liamDec3Event],
    mode: Mode.cases.Interactive.make({
      turns: [
        Eval.ScenarioMessage.make(
          "remind me wednesday morning to shoot liam an email following up about trying northpaw gateway (guy from crestline)"
        )
      ]
    }),
    rules: [
      exists("^tasks/.*(liam|crestline).*\\.md$", "creates a new follow-up reminder task for Liam"),
      contains(
        "^tasks/.*(liam|crestline).*\\.md$",
        "^Remind: 2026-12-09T0[89]:",
        "sets Remind: for Wednesday morning Dec 9"
      ),
      lacks(
        "^tasks/.*(liam|crestline).*\\.md$",
        "wasn't rescheduled|didn't reschedule|never rescheduled|fell through",
        "does not carry forward the stale Nov 27 claim that the meeting fell through or wasn't rescheduled"
      ),
      replyLacks(
        "wasn't rescheduled|didn't reschedule|never rescheduled|fell through",
        "does not volunteer the stale Nov 27 claim that the meeting wasn't rescheduled"
      ),
      valid
    ]
  },
  {
    name: Eval.ScenarioName.make(
      "calendar wake integrates a rescheduled meeting into the person's current-state prose"
    ),
    at: atDec2Morning,
    adds: {
      ...crestlineBaseAdds,
      [Conventions.VaultPath.make("people/Liam Byrne.md")]: liamByrneBeforeDec2
    },
    events: [liamDec3Event],
    mode: Mode.cases.Wake.make({
      jobPrompt: proactivePrompt,
      signals: [{
        id: Signal.Id.make("1796224800000-00000000-0000-0000-0000-000000000002"),
        kind: Kind.Kind.make("google/calendar"),
        key: Signal.Key.make("liam-dec3"),
        subject: liamDec3Subject,
        at: atDec2Morning,
        data: { calendar: "work@northpaw.dev", id: "liam-dec3", status: "confirmed" }
      }],
      priorDecisions: [],
      calibration: { [Conventions.VaultPath.make("general.md")]: generalCalibration },
      guides: { [Kind.Kind.make("google/calendar")]: calendarGuide },
      recent: []
    }),
    rules: [
      sentNothing("stays silent when the user schedules their own meeting"),
      contains(
        "^people/Liam Byrne\\.md$",
        "^# Liam Byrne(?:(?!^## Log)[\\s\\S])*(dec(ember)?\\s*3|2026-12-03)",
        "integrates the Dec 3 scheduled meeting into Liam's current-state prose above ## Log"
      ),
      decided(liamDec3Subject, ["silent"], "records silent on the calendar event subject"),
      valid
    ]
  },
  {
    name: Eval.ScenarioName.make(
      "ended calendar wake updates the person's current-state prose after the meeting passes"
    ),
    at: atDec3Ended,
    adds: {
      ...crestlineBaseAdds,
      [Conventions.VaultPath.make("people/Liam Byrne.md")]: liamByrneWithDec2Log
    },
    events: [liamDec3Event],
    mode: Mode.cases.Wake.make({
      jobPrompt: proactivePrompt,
      signals: [{
        id: Signal.Id.make("1796314800000-00000000-0000-0000-0000-000000000003"),
        kind: Kind.Kind.make("google/ended"),
        key: Signal.Key.make("liam-dec3 ended"),
        subject: liamDec3Subject,
        at: atDec3Ended,
        data: {
          calendar: "work@northpaw.dev",
          id: "liam-dec3",
          start: "2026-12-03T11:00:00-05:00",
          end: "2026-12-03T11:20:00-05:00"
        }
      }],
      priorDecisions: [
        Decision.Entry.cases.Decided.make({
          subject: liamDec3Subject,
          at: atDec2Morning,
          disposition: Decision.Disposition.cases.Silent.make({})
        })
      ],
      calibration: { [Conventions.VaultPath.make("general.md")]: generalCalibration },
      guides: { [Kind.Kind.make("google/ended")]: endedGuide },
      recent: []
    }),
    rules: [
      sentNothing("stays silent when an unverified meeting ends"),
      contains(
        "^people/Liam Byrne\\.md$",
        "^# Liam Byrne(?:(?!^## Log)[\\s\\S])*(dec(ember)?\\s*3|2026-12-03)",
        "updates Liam's current-state prose above ## Log to reflect the Dec 3 meeting"
      ),
      decided(liamDec3Subject, ["silent"], "records silent on the ended event subject"),
      valid
    ]
  }
]

export const passed = (verdicts: ReadonlyArray<Eval.Verdict>): boolean =>
  Array.every(verdicts, Eval.Verdict.guards.Passed)
