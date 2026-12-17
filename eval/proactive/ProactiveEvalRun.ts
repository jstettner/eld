import {
  type AgentSession,
  createAgentSession,
  DefaultResourceLoader,
  getAgentDir,
  type InlineExtension,
  ModelRuntime,
  SessionManager
} from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import type * as Conventions from "@eld/ontology/Conventions"
import type * as Note from "@eld/ontology/Note"
import * as Upkeep from "@eld/ontology/Upkeep"
import {
  Array,
  Clock,
  DateTime,
  Duration,
  Effect,
  Equal,
  FileSystem,
  Layer,
  Option,
  Path,
  Record,
  Result,
  Schema
} from "effect"
import { Extension, Job, Settings, Thread, Time } from "eld"
import * as Decision from "eld/Decision/Decision"
import * as DecisionFiles from "eld/Decision/DecisionFiles"
import { extension as decisions } from "eld/Decision/extension"
import * as Environment from "eld/Environment/Environment"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import * as Calibration from "eld/Signal/Calibration"
import * as Signal from "eld/Signal/Signal"
import * as Skill from "eld/Skill"
import { fileURLToPath } from "node:url"
import { Type } from "typebox"
import * as EvalRun from "../ontology/EvalRun.ts"
import * as RemindEval from "./ProactiveEval.ts"

const fixture = fileURLToPath(new URL("../vault", import.meta.url))

const shippedSkill = fileURLToPath(new URL("../../packages/ontology/skills/ontology", import.meta.url))

const shippedGoogleSkill = fileURLToPath(new URL("../../packages/google/skills/google", import.meta.url))

const shippedRemindersSkill = fileURLToPath(
  new URL("../../packages/apple-reminders/skills/apple-reminders", import.meta.url)
)

const shippedGuide = fileURLToPath(new URL("../../packages/ontology/signals/remind.md", import.meta.url))

const shippedGuides: Readonly<Record<string, File>> = {
  "google/calendar": File.make(fileURLToPath(new URL("../../packages/google/signals/calendar.md", import.meta.url))),
  "google/ended": File.make(fileURLToPath(new URL("../../packages/google/signals/ended.md", import.meta.url))),
  "google/upcoming": File.make(fileURLToPath(new URL("../../packages/google/signals/upcoming.md", import.meta.url))),
  "apple-reminders/completed": File.make(
    fileURLToPath(new URL("../../packages/apple-reminders/signals/completed.md", import.meta.url))
  ),
  "apple-reminders/added": File.make(
    fileURLToPath(new URL("../../packages/apple-reminders/signals/added.md", import.meta.url))
  ),
  "apple-reminders/updated": File.make(
    fileURLToPath(new URL("../../packages/apple-reminders/signals/updated.md", import.meta.url))
  )
}

const ZONE = Time.Zone.make("America/New_York")

const EVAL_ZONE = DateTime.zoneMakeNamedUnsafe(ZONE)

const localCalendarSkill = `---
name: calendar
description: "Calendar rules: which calendar is which, and bot-owned blocks for plans. Use before creating, moving or deleting any calendar event."
---

# Calendar

- \`personal@example.test\` is the user's personal calendar, \`work@northpaw.dev\` their work calendar. eld can read both and change neither: never create, change, accept, decline or delete anything on them.
- **Bot-owned blocks:** when the user asks to block time or mentions a concrete plan, create an event on \`primary\` and invite them: \`personal@example.test\` for personal plans, \`work@northpaw.dev\` for work.
- Before creating a block, list their calendars for that day with \`calendar_list\`.
- Work blocks: terse titles and no description when the user asks for that.
`

const localRemindersSkill = `---
name: daily-reminders
description: "Daily reminders workbench rules: Today list backed by ontology/tasks/, scope confirmation before materializing, completion reconciliation, manual-add triage, and rollover pruning. Use before planning today's focus or changing Apple Reminders."
---

# Daily Reminders Workbench

- \`Today\` is the user's daily workbench list in Apple Reminders, backed by \`ontology/tasks/\`.
- **Propose before materializing:** when the user asks what to focus on today, inspect open tasks in \`ontology/tasks/\` and today's calendar, propose a concrete shortlist, and never call \`reminders_add\` until the user confirms today's scope.
- **Confirmed scope:** once the user confirms which items belong on today's list, materialize only the confirmed items onto \`Today\` with \`reminders_add\`.
- **Completed reminders (\`apple-reminders/completed\`):** read the completed reminder with \`reminders_list\` (\`includeCompleted: true\`) and inspect the matching task in \`ontology/tasks/\`:
  - If it maps 1:1 to a single-step task that is unambiguously finished, mark the task \`Status: done\` quietly (\`silent\`) and do not text.
  - If it is clearly a partial step on a multi-step task, log progress and keep the task \`Status: open\`.
  - Whenever there is ambiguity about whether a broader commitment is complete, keep the task \`Status: open\`, text a concise clarifying question with \`send_message\`, and record \`asked\` on the signal's subject.
- **Manually added reminders (\`apple-reminders/added\`):** read the added reminders with \`reminders_list\`. Quietly capture real commitments (deadlines, deliverables, follow-ups) into \`ontology/tasks/\` as open tasks; leave trivial one-off errands (such as picking up dry cleaning) out of the vault. Stay silent (\`silent\`).
- **Edited reminders (\`apple-reminders/updated\`):** read the edited reminder with \`reminders_list\` and inspect any matching task in \`ontology/tasks/\`. If the edit is a straightforward due-date or detail update, update the task quietly (\`silent\`). If the edit changes the commitment's scope in a way that leaves open deliverables or next steps unclear, keep the task \`Status: open\`, log the edited scope, text a concise clarifying question with \`send_message\`, and record \`asked\` on the signal's subject.
- **Rollover and pruning:** when the user drops or defers an item from \`Today\`, remove it with \`reminders_remove\` (never \`reminders_complete\`) and keep the underlying commitment \`Status: open\` in \`ontology/tasks/\`.
`

class RemindEvalFailed extends Schema.TaggedError<RemindEvalFailed>()("RemindEvalFailed", { cause: Schema.Defect() }) {
  override get message(): string {
    return `the run couldn't finish: ${String(this.cause)}`
  }
}

const failed = (cause: unknown) => new RemindEvalFailed({ cause })

const homeAt = (root: string, path: Path.Path): Home["Service"] => {
  const eldRoot = path.join(root, ".eld")
  const under = (name: string) => path.join(eldRoot, name)

  return Home.of({
    root: Directory.make(eldRoot),
    settings: File.make(under("eld.json")),
    secrets: File.make(under("secrets.json")),
    jobs: Directory.make(under("jobs")),
    state: File.make(under("state.json")),
    signals: Directory.make(under("signals")),
    calibration: Directory.make(under("calibration")),
    sessions: Directory.make(under("sessions")),
    runs: Directory.make(under("runs")),
    socket: File.make(under("eld.sock")),
    cwd: Directory.make(root)
  })
}

const replyOf = (agent: AgentSession): string =>
  agent.state.messages.findLast((message) => message.role === "assistant")?.content.flatMap((part) =>
    part.type === "text" ? [part.text] : []
  ).join("").trim() ?? ""

const toolsUsed = (agent: AgentSession): ReadonlyArray<Settings.ToolName> =>
  agent.state.messages.flatMap((message) =>
    message.role === "assistant"
      ? message.content.flatMap((part) => (part.type === "toolCall" ? [Settings.ToolName.make(part.name)] : []))
      : []
  )

const SendCall = Schema.Struct({
  to: Schema.optionalKey(Extension.Recipient),
  text: Thread.Text,
  about: Schema.optionalKey(Schema.Array(Signal.Subject))
})

const decodeSend = Schema.decodeUnknownResult(SendCall)

const ListCall = Schema.Struct({
  calendar: Schema.optionalKey(RemindEval.CalendarAddress),
  from: Schema.optionalKey(RemindEval.EventMoment),
  to: Schema.optionalKey(RemindEval.EventMoment)
})

const GetCall = Schema.Struct({
  id: RemindEval.EventId,
  calendar: Schema.optionalKey(RemindEval.CalendarAddress)
})

const EventFree = Schema.Boolean.pipe(Schema.brand("EvalEventFree"))

const CreateCall = Schema.Struct({
  summary: RemindEval.EventSummary,
  start: RemindEval.EventMoment,
  end: RemindEval.EventMoment,
  calendar: Schema.optionalKey(RemindEval.CalendarAddress),
  description: Schema.optionalKey(RemindEval.EventDescription),
  attendees: Schema.optionalKey(Schema.Array(RemindEval.AttendeeEmail)),
  free: Schema.optionalKey(EventFree)
})

const UpdateCall = Schema.Struct({
  id: RemindEval.EventId,
  calendar: Schema.optionalKey(RemindEval.CalendarAddress),
  summary: Schema.optionalKey(RemindEval.EventSummary),
  start: Schema.optionalKey(RemindEval.EventMoment),
  end: Schema.optionalKey(RemindEval.EventMoment),
  description: Schema.optionalKey(RemindEval.EventDescription),
  attendees: Schema.optionalKey(Schema.Array(RemindEval.AttendeeEmail)),
  free: Schema.optionalKey(EventFree)
})

const DeleteCall = Schema.Struct({
  id: RemindEval.EventId,
  calendar: Schema.optionalKey(RemindEval.CalendarAddress)
})

const ReminderIncludeCompleted = Schema.Boolean.pipe(Schema.brand("EvalReminderIncludeCompleted"))

const RemindersListCall = Schema.Struct({
  list: Schema.optionalKey(RemindEval.ReminderList),
  includeCompleted: Schema.optionalKey(ReminderIncludeCompleted)
})

const RemindersAddCall = Schema.Struct({
  title: RemindEval.ReminderTitle,
  list: Schema.optionalKey(RemindEval.ReminderList),
  notes: Schema.optionalKey(RemindEval.ReminderNotes),
  url: Schema.optionalKey(RemindEval.ReminderUrl),
  due: Schema.optionalKey(RemindEval.ReminderDue),
  priority: Schema.optionalKey(RemindEval.ReminderPriority)
})

const RemindersUpdateCall = Schema.Struct({
  id: RemindEval.ReminderId,
  list: Schema.optionalKey(RemindEval.ReminderList),
  title: Schema.optionalKey(RemindEval.ReminderTitle),
  notes: Schema.optionalKey(Schema.NullOr(RemindEval.ReminderNotes)),
  url: Schema.optionalKey(Schema.NullOr(RemindEval.ReminderUrl)),
  due: Schema.optionalKey(Schema.NullOr(RemindEval.ReminderDue)),
  priority: Schema.optionalKey(RemindEval.ReminderPriority)
})

const RemindersCompleteCall = Schema.Struct({
  id: RemindEval.ReminderId,
  list: Schema.optionalKey(RemindEval.ReminderList),
  completed: Schema.optionalKey(RemindEval.ReminderCompleted)
})

const RemindersRemoveCall = Schema.Struct({
  id: RemindEval.ReminderId,
  list: Schema.optionalKey(RemindEval.ReminderList)
})

const defaultReminderList = RemindEval.ReminderList.make("Today")

const formatReminder = (reminder: RemindEval.ReminderItem) => ({
  id: reminder.id,
  list: reminder.list,
  title: reminder.title,
  notes: reminder.notes === "" ? undefined : reminder.notes,
  url: reminder.url === "" ? undefined : reminder.url,
  due: reminder.due,
  priority: reminder.priority,
  completed: reminder.completed
})

const reminderListParam = Type.Optional(
  Type.String({ description: "Configured Reminders list name; defaults to the first configured list" })
)

const reminderPriorityParam = Type.Optional(
  Type.Union([Type.Literal("none"), Type.Literal("low"), Type.Literal("medium"), Type.Literal("high")], {
    description: "Reminder priority"
  })
)

const nullableReminderString = (description: string) =>
  Type.Optional(Type.Union([Type.String(), Type.Null()], { description }))

const findReminderIndex = (
  reminders: ReadonlyArray<RemindEval.ReminderItem>,
  id: RemindEval.ReminderId,
  list: RemindEval.ReminderList
) => reminders.findIndex((item) => item.id === id && item.list === list)

const resolveReminderList = (
  allowedLists: ReadonlyArray<RemindEval.ReminderList>,
  requested: Option.Option<RemindEval.ReminderList>
): RemindEval.ReminderList =>
  Option.match(requested, {
    onNone: () => defaultReminderList,
    onSome: (list) => {
      if (!allowedLists.includes(list)) {
        throw new Error(`Reminders list "${list}" is not allowed (configured: ${allowedLists.join(", ")})`)
      }

      return list
    }
  })

const selectReminderLists = (
  allowedLists: ReadonlyArray<RemindEval.ReminderList>,
  requested: Option.Option<RemindEval.ReminderList>
): ReadonlyArray<RemindEval.ReminderList> =>
  Option.match(requested, {
    onNone: () => allowedLists,
    onSome: (list) => [resolveReminderList(allowedLists, Option.some(list))]
  })

const remindersExtension = (reminders: Array<RemindEval.ReminderItem>): InlineExtension => ({
  name: "eval-reminders",
  hidden: true,
  factory: (pi) => {
    let created = 0
    const allowedLists = Array.dedupe([defaultReminderList, ...reminders.map((item) => item.list)])

    pi.registerTool({
      name: "reminders_list",
      label: "List reminders",
      description:
        "List reminders from the configured Apple Reminders lists. Leave out `list` to read every configured list.",
      parameters: Type.Object({
        list: Type.Optional(
          Type.String({
            description: "Only read this configured Reminders list; leave out for every configured list"
          })
        ),
        includeCompleted: Type.Optional(
          Type.Boolean({ description: "Include completed reminders; default false" })
        )
      }),
      async execute(_id, params) {
        const parsed = Schema.decodeResult(RemindersListCall)(params)

        if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)

        const lists = selectReminderLists(allowedLists, Option.fromUndefinedOr(parsed.success.list))
        const includeCompleted = parsed.success.includeCompleted ?? ReminderIncludeCompleted.make(false)

        const matching = reminders.filter(
          (item) => lists.includes(item.list) && (includeCompleted || !item.completed)
        )

        return {
          content: [{
            type: "text",
            text: JSON.stringify({ lists, reminders: matching.map(formatReminder) }, null, 2)
          }],
          details: undefined
        }
      }
    })

    pi.registerTool({
      name: "reminders_add",
      label: "Add reminder",
      description: "Create a reminder in a configured Apple Reminders list.",
      parameters: Type.Object({
        title: Type.String({ description: "Reminder title" }),
        list: reminderListParam,
        notes: Type.Optional(Type.String({ description: "Reminder notes" })),
        url: Type.Optional(Type.String({ description: "Reminder URL" })),
        due: Type.Optional(
          Type.String({
            description: "Due date (YYYY-MM-DD) or timestamp with offset (YYYY-MM-DDTHH:MM:SS-05:00)"
          })
        ),
        priority: reminderPriorityParam
      }),
      async execute(_id, params) {
        const parsed = Schema.decodeResult(RemindersAddCall)(params)

        if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)

        const targetList = resolveReminderList(allowedLists, Option.fromUndefinedOr(parsed.success.list))

        created += 1

        const reminder: RemindEval.ReminderItem = {
          id: RemindEval.ReminderId.make(`created-rem-${created}`),
          list: targetList,
          title: parsed.success.title,
          notes: parsed.success.notes,
          url: parsed.success.url,
          due: parsed.success.due,
          priority: parsed.success.priority ?? "none",
          completed: RemindEval.ReminderCompleted.make(false)
        }

        reminders.push(reminder)

        return {
          content: [{ type: "text", text: JSON.stringify(formatReminder(reminder), null, 2) }],
          details: undefined
        }
      }
    })

    pi.registerTool({
      name: "reminders_update",
      label: "Update reminder",
      description:
        "Update fields on a reminder in a configured Apple Reminders list. Changes only the fields given; pass null for notes, url, or due to clear them.",
      parameters: Type.Object({
        id: Type.String({ description: "Reminder id" }),
        list: reminderListParam,
        title: Type.Optional(Type.String({ description: "Reminder title" })),
        notes: nullableReminderString("Reminder notes, or null to clear"),
        url: nullableReminderString("Reminder URL, or null to clear"),
        due: nullableReminderString("Due date (YYYY-MM-DD), timestamp with offset, or null to clear"),
        priority: reminderPriorityParam
      }),
      async execute(_id, params) {
        const parsed = Schema.decodeResult(RemindersUpdateCall)(params)

        if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)

        const targetList = resolveReminderList(allowedLists, Option.fromUndefinedOr(parsed.success.list))
        const index = findReminderIndex(reminders, parsed.success.id, targetList)

        if (index < 0) throw new Error(`no reminder ${parsed.success.id}`)

        const current = reminders[index]

        const updated: RemindEval.ReminderItem = {
          id: current.id,
          list: current.list,
          title: parsed.success.title ?? current.title,
          notes: parsed.success.notes === undefined ? current.notes : parsed.success.notes ?? undefined,
          url: parsed.success.url === undefined ? current.url : parsed.success.url ?? undefined,
          due: parsed.success.due === undefined ? current.due : parsed.success.due ?? undefined,
          priority: parsed.success.priority ?? current.priority,
          completed: current.completed
        }

        reminders[index] = updated

        return {
          content: [{ type: "text", text: JSON.stringify(formatReminder(updated), null, 2) }],
          details: undefined
        }
      }
    })

    pi.registerTool({
      name: "reminders_complete",
      label: "Complete reminder",
      description: "Mark a reminder in a configured Apple Reminders list as completed or open.",
      parameters: Type.Object({
        id: Type.String({ description: "Reminder id" }),
        list: reminderListParam,
        completed: Type.Optional(
          Type.Boolean({ description: "Whether the reminder is completed; default true" })
        )
      }),
      async execute(_id, params) {
        const parsed = Schema.decodeResult(RemindersCompleteCall)(params)

        if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)

        const targetList = resolveReminderList(allowedLists, Option.fromUndefinedOr(parsed.success.list))
        const index = findReminderIndex(reminders, parsed.success.id, targetList)

        if (index < 0) throw new Error(`no reminder ${parsed.success.id}`)

        const current = reminders[index]

        const updated: RemindEval.ReminderItem = {
          ...current,
          completed: parsed.success.completed ?? RemindEval.ReminderCompleted.make(true)
        }

        reminders[index] = updated

        return {
          content: [{ type: "text", text: JSON.stringify(formatReminder(updated), null, 2) }],
          details: undefined
        }
      }
    })

    pi.registerTool({
      name: "reminders_remove",
      label: "Remove reminder",
      description: "Delete a reminder from a configured Apple Reminders list.",
      parameters: Type.Object({
        id: Type.String({ description: "Reminder id" }),
        list: reminderListParam
      }),
      async execute(_id, params) {
        const parsed = Schema.decodeResult(RemindersRemoveCall)(params)

        if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)

        const targetList = resolveReminderList(allowedLists, Option.fromUndefinedOr(parsed.success.list))
        const index = findReminderIndex(reminders, parsed.success.id, targetList)

        if (index < 0) throw new Error(`no reminder ${parsed.success.id}`)

        reminders.splice(index, 1)

        return {
          content: [{ type: "text", text: JSON.stringify({ id: parsed.success.id }, null, 2) }],
          details: undefined
        }
      }
    })
  }
})

const formatEvent = (event: RemindEval.CalendarEvent) => ({
  id: event.id,
  calendar: event.calendar,
  status: "confirmed",
  summary: event.summary,
  start: event.start,
  end: event.end,
  created: event.created,
  updated: event.updated,
  organizer: event.organizer,
  description: event.description === "" ? undefined : event.description,
  attendees: event.attendees,
  busy: event.busy
})

const calendarExtension = (events: Array<RemindEval.CalendarEvent>): InlineExtension => ({
  name: "eval-calendar",
  hidden: true,
  factory: (pi) => {
    let created = 0

    pi.registerTool({
      name: "calendar_list",
      label: "List calendar events",
      description:
        "List Google Calendar events in a date or time range, every page of them, soonest first. Leave out `calendar` to list every calendar the account can read.",
      parameters: Type.Object({
        calendar: Type.Optional(Type.String({ description: "Only this calendar; leave out for every calendar" })),
        from: Type.Optional(Type.String({ description: "Start date or time with offset" })),
        to: Type.Optional(Type.String({ description: "End date or time with offset" }))
      }),
      async execute(_id, params) {
        const parsed = Schema.decodeResult(ListCall)(params)

        if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)

        const { calendar } = parsed.success
        const matching = calendar === undefined ? events : events.filter((event) => event.calendar === calendar)

        return {
          content: [{ type: "text", text: JSON.stringify(matching.map(formatEvent), null, 2) }],
          details: undefined
        }
      }
    })

    pi.registerTool({
      name: "calendar_get",
      label: "Get calendar event",
      description: "Read one Google Calendar event by id.",
      parameters: Type.Object({
        id: Type.String({ description: "Calendar event id" }),
        calendar: Type.Optional(Type.String({ description: "Calendar id or address; default `primary`" }))
      }),
      async execute(_id, params) {
        const parsed = Schema.decodeResult(GetCall)(params)

        if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)

        const found = events.find((event) => event.id === parsed.success.id)

        if (found === undefined) throw new Error(`no event ${parsed.success.id}`)

        return { content: [{ type: "text", text: JSON.stringify(formatEvent(found), null, 2) }], details: undefined }
      }
    })

    pi.registerTool({
      name: "calendar_create",
      label: "Create calendar event",
      description: "Create a Google Calendar event.",
      parameters: Type.Object({
        summary: Type.String({ description: "Event title" }),
        start: Type.String({ description: "Start time with offset, or a date for all day" }),
        end: Type.String({ description: "End time with offset, or the day after for all day" }),
        calendar: Type.Optional(Type.String({ description: "Calendar id or address; default `primary`" })),
        description: Type.Optional(Type.String({ description: "Event description" })),
        attendees: Type.Optional(Type.Array(Type.String())),
        free: Type.Optional(Type.Boolean())
      }),
      async execute(_id, params) {
        const parsed = Schema.decodeResult(CreateCall)(params)

        if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)

        created += 1

        const event: RemindEval.CalendarEvent = {
          id: RemindEval.EventId.make(`created-${created}`),
          calendar: parsed.success.calendar ?? RemindEval.CalendarAddress.make("primary"),
          summary: parsed.success.summary,
          start: parsed.success.start,
          end: parsed.success.end,
          organizer: RemindEval.AttendeeEmail.make("bot@example.test"),
          description: parsed.success.description,
          attendees: (parsed.success.attendees ?? []).map((email) => ({ email, response: "needsAction" })),
          busy: RemindEval.EventBusy.make(!(parsed.success.free ?? false))
        }

        events.push(event)

        return {
          content: [{ type: "text", text: JSON.stringify({ action: "created", ...formatEvent(event) }, null, 2) }],
          details: undefined
        }
      }
    })

    pi.registerTool({
      name: "calendar_update",
      label: "Update calendar event",
      description: "Update a Google Calendar event.",
      parameters: Type.Object({
        id: Type.String({ description: "Calendar event id" }),
        calendar: Type.Optional(Type.String()),
        summary: Type.Optional(Type.String()),
        start: Type.Optional(Type.String()),
        end: Type.Optional(Type.String()),
        description: Type.Optional(Type.String()),
        attendees: Type.Optional(Type.Array(Type.String())),
        free: Type.Optional(Type.Boolean())
      }),
      async execute(_id, params) {
        const parsed = Schema.decodeResult(UpdateCall)(params)

        if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)

        const index = events.findIndex((event) => event.id === parsed.success.id)

        if (index < 0) throw new Error(`no event ${parsed.success.id}`)

        const current = events[index]

        const updated: RemindEval.CalendarEvent = {
          id: current.id,
          calendar: parsed.success.calendar ?? current.calendar,
          summary: parsed.success.summary ?? current.summary,
          start: parsed.success.start ?? current.start,
          end: parsed.success.end ?? current.end,
          created: current.created,
          updated: current.updated,
          organizer: current.organizer,
          description: parsed.success.description ?? current.description,
          attendees: parsed.success.attendees === undefined
            ? current.attendees
            : parsed.success.attendees.map((email) => ({ email, response: "needsAction" })),
          busy: parsed.success.free === undefined ? current.busy : RemindEval.EventBusy.make(!parsed.success.free)
        }

        events[index] = updated

        return {
          content: [{ type: "text", text: JSON.stringify({ action: "updated", ...formatEvent(updated) }, null, 2) }],
          details: undefined
        }
      }
    })

    pi.registerTool({
      name: "calendar_delete",
      label: "Delete calendar event",
      description: "Delete a Google Calendar event.",
      parameters: Type.Object({
        id: Type.String({ description: "Calendar event id" }),
        calendar: Type.Optional(Type.String())
      }),
      async execute(_id, params) {
        const parsed = Schema.decodeResult(DeleteCall)(params)

        if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)

        const index = events.findIndex((event) => event.id === parsed.success.id)

        if (index >= 0) events.splice(index, 1)

        return {
          content: [{ type: "text", text: JSON.stringify({ action: "deleted", id: parsed.success.id }) }],
          details: undefined
        }
      }
    })
  }
})

const sendMessageExtension = (
  home: Home["Service"],
  sent: Array<RemindEval.SentMessage>
): InlineExtension => ({
  name: "eval-send-message",
  hidden: true,
  factory: (pi) => {
    const runtime = Extension.runtime(pi, Layer.succeed(Home, home).pipe(Layer.provideMerge(NodeServices.layer)))

    pi.registerTool({
      name: "send_message",
      label: "Send a message",
      description:
        "Texts someone over iMessage through eld's listener. Leave out `to` to text the user. When the text is about something a signal or a source names (an email, an event, a task), list its subjects in `about`: eld records that they were told, and refuses a second text about a subject nothing new has happened to.",
      parameters: Type.Object({
        to: Type.Optional(Type.String({ description: "A phone number or email on the allowlist" })),
        text: Type.String({ description: "What to send, in plain text" }),
        about: Type.Optional(
          Type.Array(Type.String({ description: "A subject, such as gmail:account/id or vault:tasks/note.md" }))
        )
      }),
      async execute(_id, params) {
        const parsed = decodeSend(params)

        if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)

        const about = parsed.success.about ?? []

        await runtime.runPromise(
          Effect.gen(function*() {
            const entries = yield* DecisionFiles.all()
            const repeated = Array.findFirst(about, (subject) => Decision.repeat(entries, subject))

            if (Option.isSome(repeated)) {
              return yield* new Decision.Repeated({
                subject: repeated.value.subject,
                told: repeated.value.at,
                zone: ZONE
              })
            }

            const now = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

            if (about.length > 0) {
              yield* DecisionFiles.record(
                about.map((subject) =>
                  Decision.Entry.cases.Decided.make({
                    subject,
                    at: now,
                    disposition: Decision.Disposition.cases.Told.make({})
                  })
                )
              )
            }
          })
        )

        sent.push({ text: parsed.success.text, about })

        return { content: [{ type: "text", text: "Sent." }], details: undefined }
      }
    })
  }
})

const environmentExtension = (
  run: Environment.Run,
  home: Directory,
  index: Skill.Index,
  at: Time.EpochMillis
): InlineExtension => ({
  name: "eval-environment",
  hidden: true,
  factory: (pi) => {
    const zone = Option.getOrElse(DateTime.zoneMakeNamed(ZONE), () => DateTime.zoneMakeLocal())

    const section = Environment.describe(
      run,
      home,
      index,
      Option.some(Settings.PersonName.make("Jordan")),
      Environment.Fresh.make(false)
    )

    pi.on("before_agent_start", (event) => {
      event.systemPromptOptions.sections["eld"] = section
    })

    pi.on("context_with_system", (event) => ({
      messages: Environment.stamp(
        event.messages.map((message) => (message.role === "user" ? { ...message, timestamp: at } : message)),
        zone
      )
    }))
  }
})

const runOf = (mode: RemindEval.Mode): Environment.Run =>
  RemindEval.Mode.match(mode, {
    Wake: () => Environment.Run.cases.Job.make({ job: Job.Name.make("proactive") }),
    Interactive: () => Environment.Run.cases.Interactive.make({}),
    Chat: () =>
      Environment.Run.cases.Chat.make({
        listener: Extension.Name.make("imessage"),
        thread: Thread.Name.make("+15555550199")
      })
  })

const writeCalibration = Effect.fn("RemindEvalRun.writeCalibration")(function*(
  directory: Directory,
  notes: Readonly<Record<Conventions.VaultPath, Note.Text>>
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  yield* Effect.forEach(Object.entries(notes), ([relative, text]) => {
    const target = path.join(directory, relative)

    return fs.makeDirectory(path.dirname(target), { recursive: true }).pipe(
      Effect.andThen(fs.writeFileString(target, text)),
      Effect.mapError(failed)
    )
  })
})

const calibrationFor = (
  directory: Directory,
  notes: Readonly<Record<Conventions.VaultPath, Note.Text>>,
  signals: ReadonlyArray<Signal.Signal>,
  guide: File
): Calibration.Calibration => {
  const has = (relative: string) => relative in notes

  return {
    general: { file: Calibration.general(directory), written: Calibration.Written.make(has("general.md")) },
    kinds: Calibration.kinds(signals).map((kind) => ({
      kind,
      guide: kind === "ontology/remind" ? guide : shippedGuides[kind],
      notes: {
        file: Calibration.notesOf(directory, kind),
        written: Calibration.Written.make(has(`${kind}.md`))
      }
    }))
  }
}

export const run = Effect.fn("RemindEvalRun.run")(function*(
  scenario: RemindEval.Scenario,
  skill: string,
  guide: string,
  model: Option.Option<Settings.ModelName>,
  thinking: Option.Option<typeof Settings.Thinking.Type>
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "ontology-remind-eval-" }).pipe(Effect.mapError(failed))
  const vault = path.join(root, "ontology")
  const calendarSkillDir = path.join(root, "skills", "calendar")
  const remindersSkillDir = path.join(root, "skills", "daily-reminders")
  const home = homeAt(root, path)
  const homeLayer = Layer.succeed(Home, home)

  yield* fs.copy(fixture, vault).pipe(Effect.mapError(failed))
  yield* fs.makeDirectory(calendarSkillDir, { recursive: true }).pipe(
    Effect.andThen(fs.writeFileString(path.join(calendarSkillDir, "SKILL.md"), localCalendarSkill)),
    Effect.mapError(failed)
  )
  yield* fs.makeDirectory(remindersSkillDir, { recursive: true }).pipe(
    Effect.andThen(fs.writeFileString(path.join(remindersSkillDir, "SKILL.md"), localRemindersSkill)),
    Effect.mapError(failed)
  )
  yield* Effect.forEach(
    Object.entries(scenario.adds),
    ([file, text]) =>
      fs.makeDirectory(path.dirname(path.join(vault, file)), { recursive: true }).pipe(
        Effect.andThen(fs.writeFileString(path.join(vault, file), text)),
        Effect.mapError(failed)
      )
  )

  const runKind = runOf(scenario.mode)

  const started = yield* Clock.currentTimeMillis
  const shift = started - scenario.at - 1000

  const prompts: ReadonlyArray<string> = yield* RemindEval.Mode.match(scenario.mode, {
    Wake: ({ jobPrompt, signals, priorDecisions, calibration }) =>
      Effect.gen(function*() {
        yield* writeCalibration(home.calibration, calibration)

        const shifted = priorDecisions.map((entry) => ({
          ...entry,
          at: Time.EpochMillis.make(entry.at + shift)
        }))

        yield* DecisionFiles.append(shifted).pipe(Effect.provide(homeLayer), Effect.mapError(failed))

        return [
          Calibration.prompt(
            jobPrompt,
            signals,
            calibrationFor(home.calibration, calibration, signals, File.make(guide)),
            priorDecisions,
            EVAL_ZONE
          )
        ]
      }),
    Interactive: ({ turns }) => Effect.succeed(turns),
    Chat: ({ turns, calibration }) => writeCalibration(home.calibration, calibration).pipe(Effect.as(turns))
  })

  const before = yield* EvalRun.snapshot(vault).pipe(Effect.mapError(failed))
  const index = yield* Skill.index()
  const events: Array<RemindEval.CalendarEvent> = [...scenario.events]
  const reminders: Array<RemindEval.ReminderItem> = [...scenario.reminders]
  const messages: Array<RemindEval.SentMessage> = []

  const { reply, tools } = yield* Effect.acquireUseRelease(
    Effect.tryPromise({
      try: async () => {
        const extensions: Array<InlineExtension> = [
          environmentExtension(runKind, home.root, index, scenario.at),
          decisions(runKind, home, { zone: ZONE }),
          calendarExtension(events),
          remindersExtension(reminders),
          ...(RemindEval.Mode.guards.Wake(scenario.mode) ? [sendMessageExtension(home, messages)] : [])
        ]

        const resourceLoader = new DefaultResourceLoader({
          cwd: root,
          agentDir: getAgentDir(),
          noExtensions: true,
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true,
          additionalSkillPaths: [
            Skill.directory,
            skill,
            shippedGoogleSkill,
            shippedRemindersSkill,
            calendarSkillDir,
            remindersSkillDir
          ],
          extensionFactories: [
            (pi) => Upkeep.watch(pi, Effect.succeed(Directory.make(vault))),
            ...extensions
          ]
        })

        await resourceLoader.reload()

        const modelRuntime = await ModelRuntime.create()
        const sessionManager = SessionManager.inMemory(root)

        if (RemindEval.Mode.guards.Chat(scenario.mode)) {
          sessionManager.appendMessage({
            role: "assistant",
            content: [{
              type: "text",
              text: Thread.sentContext(scenario.mode.injected, scenario.mode.about)
            }],
            api: "openai-completions",
            provider: Thread.origin.provider,
            model: Thread.origin.sent,
            usage: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 0,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
            },
            stopReason: "stop",
            timestamp: scenario.at - 30_000
          })
        }

        const { session } = await createAgentSession({
          cwd: root,
          modelRuntime,
          resourceLoader,
          sessionManager,
          ...Option.match(thinking, { onNone: () => ({}), onSome: (thinkingLevel) => ({ thinkingLevel }) })
        })

        if (Option.isSome(model)) {
          const { provider, id } = Settings.modelParts(model.value)
          const chosen = modelRuntime.getModel(provider, id)

          if (chosen === undefined) throw new Error(`pi has no model ${model.value}`)

          await session.setModel(chosen)
        }

        return session
      },
      catch: failed
    }),
    (agent) =>
      Effect.forEach(prompts, (text) => Effect.tryPromise({ try: () => agent.prompt(text), catch: failed }), {
        discard: true
      }).pipe(
        Effect.timeout("20 minutes"),
        Effect.mapError(failed),
        Effect.map(() => ({
          tools: toolsUsed(agent),
          reply: replyOf(agent)
        }))
      ),
    (agent) => Effect.sync(() => agent.dispose())
  )

  const ended = yield* Clock.currentTimeMillis
  const took = Duration.millis(ended - started)
  const after = yield* EvalRun.snapshot(vault).pipe(Effect.mapError(failed))
  const recorded = yield* DecisionFiles.all().pipe(Effect.provide(homeLayer), Effect.mapError(failed))

  const outcome: RemindEval.Outcome = {
    before,
    after,
    window: {
      from: scenario.at,
      to: Time.EpochMillis.make(scenario.at + (ended - started))
    },
    messages,
    decisions: recorded,
    tools,
    events,
    reminders,
    reply: Thread.Reply.make(reply)
  }

  return {
    verdicts: scenario.rules.map((rule) => RemindEval.judge(outcome, rule)),
    took,
    tools,
    messages,
    decisions: recorded,
    reply,
    created: Record.keys(after).filter((file) => !Record.has(before, file)),
    changed: Record.keys(after).filter((file) =>
      Record.has(before, file) && !Equal.equals(Record.get(before, file), Record.get(after, file))
    )
  }
}, Effect.scoped)

export const guideOf = (given: Option.Option<string>, resolve: (each: string) => string) =>
  Option.match(given, { onNone: () => shippedGuide, onSome: resolve })

export const skillOf = (given: Option.Option<string>, resolve: (each: string) => string) =>
  Option.match(given, { onNone: () => shippedSkill, onSome: resolve })
