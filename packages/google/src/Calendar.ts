import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { DateTime, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { Extension } from "eld"
import { Home } from "eld/Home"
import { Type } from "typebox"
import { Auth, Endpoints } from "./Auth.ts"
import * as Tools from "./Calendar/Tools.ts"

const services = Auth.layer.pipe(
  Layer.provideMerge(Endpoints.layer),
  Layer.provideMerge(DateTime.layerCurrentZoneLocal),
  Layer.provideMerge(Home.layer),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(FetchHttpClient.layer)
)

const updatesSchema = Type.Optional(
  Type.Union([Type.Literal("all"), Type.Literal("externalOnly"), Type.Literal("none")], {
    description: "Who Google emails about the change; default `all`"
  })
)

const calendarSchema = Type.Optional(
  Type.String({ description: "Calendar id or address; default `primary`" })
)

export default function(pi: ExtensionAPI) {
  const runtime = Extension.runtime(pi, services)

  pi.registerTool({
    name: "calendar_list",
    label: "List calendar events",
    description:
      "List Google Calendar events in a date or time range, every page of them, soonest first. Leave out `calendar` to list every calendar the account can read.",
    parameters: Type.Object({
      calendar: Type.Optional(
        Type.String({
          description:
            "Only this calendar (`primary` or another's address); leave out for every calendar the account can read"
        })
      ),
      from: Type.Optional(
        Type.String({
          description:
            "Start time with offset (2026-12-01T09:00:00-05:00), or a date (2026-12-01) for its midnight here; default now"
        })
      ),
      to: Type.Optional(
        Type.String({
          description: "End time with offset, or a date to include all of it; default a week after `from`"
        })
      )
    }),
    async execute(_id, params) {
      return { content: [{ type: "text", text: await runtime.runPromise(Tools.list(params)) }], details: undefined }
    }
  })

  pi.registerTool({
    name: "calendar_get",
    label: "Get calendar event",
    description: "Read one Google Calendar event by id.",
    parameters: Type.Object({
      id: Type.String({ description: "Calendar event id" }),
      calendar: calendarSchema
    }),
    async execute(_id, params) {
      return { content: [{ type: "text", text: await runtime.runPromise(Tools.get(params)) }], details: undefined }
    }
  })

  pi.registerTool({
    name: "calendar_create",
    label: "Create calendar event",
    description:
      "Create a Google Calendar event. Times carry an offset (2026-12-01T09:00:00-05:00) or are dates (2026-12-01) for all day, where `end` is the day after. Google emails attendees unless `updates` says otherwise.",
    parameters: Type.Object({
      summary: Type.String({ description: "Event title" }),
      start: Type.String({ description: "Start time with offset, or a date for all day" }),
      end: Type.String({ description: "End time with offset, or the day after for all day" }),
      calendar: calendarSchema,
      location: Type.Optional(Type.String({ description: "Event location" })),
      description: Type.Optional(Type.String({ description: "Event description" })),
      attendees: Type.Optional(
        Type.Array(Type.String({ description: "Attendee email address" }), { description: "Attendee email addresses" })
      ),
      free: Type.Optional(Type.Boolean({ description: "Show as free instead of busy" })),
      updates: updatesSchema
    }),
    async execute(_id, params) {
      return { content: [{ type: "text", text: await runtime.runPromise(Tools.create(params)) }], details: undefined }
    }
  })

  pi.registerTool({
    name: "calendar_update",
    label: "Update calendar event",
    description:
      "Update a Google Calendar event. Changes only the fields given; `attendees` replaces the whole list. Google emails attendees unless `updates` says otherwise.",
    parameters: Type.Object({
      id: Type.String({ description: "Calendar event id" }),
      calendar: calendarSchema,
      summary: Type.Optional(Type.String({ description: "Event title" })),
      start: Type.Optional(Type.String({ description: "Start time with offset, or a date for all day" })),
      end: Type.Optional(Type.String({ description: "End time with offset, or the day after for all day" })),
      location: Type.Optional(Type.String({ description: "Event location" })),
      description: Type.Optional(Type.String({ description: "Event description" })),
      attendees: Type.Optional(
        Type.Array(Type.String({ description: "Attendee email address" }), {
          description: "Replaces the whole attendee list"
        })
      ),
      free: Type.Optional(Type.Boolean({ description: "Show as free (`true`) or busy (`false`)" })),
      updates: updatesSchema
    }),
    async execute(_id, params) {
      return { content: [{ type: "text", text: await runtime.runPromise(Tools.update(params)) }], details: undefined }
    }
  })

  pi.registerTool({
    name: "calendar_delete",
    label: "Delete calendar event",
    description: "Delete a Google Calendar event. Google emails attendees unless `updates` says otherwise.",
    parameters: Type.Object({
      id: Type.String({ description: "Calendar event id" }),
      calendar: calendarSchema,
      updates: updatesSchema
    }),
    async execute(_id, params) {
      return { content: [{ type: "text", text: await runtime.runPromise(Tools.remove(params)) }], details: undefined }
    }
  })

  pi.registerTool({
    name: "calendar_rsvp",
    label: "RSVP to calendar event",
    description: "Answer a Google Calendar invitation as the given calendar.",
    parameters: Type.Object({
      id: Type.String({ description: "Calendar event id" }),
      answer: Type.Union([Type.Literal("accepted"), Type.Literal("declined"), Type.Literal("tentative")], {
        description: "Invitation answer"
      }),
      calendar: calendarSchema,
      updates: updatesSchema
    }),
    async execute(_id, params) {
      return { content: [{ type: "text", text: await runtime.runPromise(Tools.rsvp(params)) }], details: undefined }
    }
  })
}
