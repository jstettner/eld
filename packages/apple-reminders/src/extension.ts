import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { Extension } from "eld"
import { Home } from "eld/Home"
import { Type } from "typebox"
import * as Client from "./Client.ts"
import * as Helper from "./Helper.ts"
import * as Tools from "./Tools.ts"

const client = Layer.unwrap(Effect.map(Helper.configuredPath(), Client.make))

const services = client.pipe(
  Layer.provideMerge(Home.layer),
  Layer.provideMerge(NodeServices.layer)
)

const listSchema = Type.Optional(
  Type.String({ description: "Configured Reminders list name; defaults to the first configured list" })
)

const prioritySchema = Type.Optional(
  Type.Union([Type.Literal("none"), Type.Literal("low"), Type.Literal("medium"), Type.Literal("high")], {
    description: "Reminder priority"
  })
)

const nullableString = (description: string) => Type.Optional(Type.Union([Type.String(), Type.Null()], { description }))

export default function(pi: ExtensionAPI) {
  const runtime = Extension.runtime(pi, services)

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
      return { content: [{ type: "text", text: await runtime.runPromise(Tools.list(params)) }], details: undefined }
    }
  })

  pi.registerTool({
    name: "reminders_add",
    label: "Add reminder",
    description: "Create a reminder in a configured Apple Reminders list.",
    parameters: Type.Object({
      title: Type.String({ description: "Reminder title" }),
      list: listSchema,
      notes: Type.Optional(Type.String({ description: "Reminder notes" })),
      url: Type.Optional(Type.String({ description: "Reminder URL" })),
      due: Type.Optional(
        Type.String({
          description: "Due date (YYYY-MM-DD) or timestamp with offset (YYYY-MM-DDTHH:MM:SS-05:00)"
        })
      ),
      priority: prioritySchema
    }),
    async execute(_id, params) {
      return { content: [{ type: "text", text: await runtime.runPromise(Tools.add(params)) }], details: undefined }
    }
  })

  pi.registerTool({
    name: "reminders_update",
    label: "Update reminder",
    description:
      "Update fields on a reminder in a configured Apple Reminders list. Changes only the fields given; pass null for notes, url, or due to clear them.",
    parameters: Type.Object({
      id: Type.String({ description: "Reminder id" }),
      list: listSchema,
      title: Type.Optional(Type.String({ description: "Reminder title" })),
      notes: nullableString("Reminder notes, or null to clear"),
      url: nullableString("Reminder URL, or null to clear"),
      due: nullableString("Due date (YYYY-MM-DD), timestamp with offset, or null to clear"),
      priority: prioritySchema
    }),
    async execute(_id, params) {
      return { content: [{ type: "text", text: await runtime.runPromise(Tools.update(params)) }], details: undefined }
    }
  })

  pi.registerTool({
    name: "reminders_complete",
    label: "Complete reminder",
    description: "Mark a reminder in a configured Apple Reminders list as completed or open.",
    parameters: Type.Object({
      id: Type.String({ description: "Reminder id" }),
      list: listSchema,
      completed: Type.Optional(
        Type.Boolean({ description: "Whether the reminder is completed; default true" })
      )
    }),
    async execute(_id, params) {
      return {
        content: [{ type: "text", text: await runtime.runPromise(Tools.complete(params)) }],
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
      list: listSchema
    }),
    async execute(_id, params) {
      return { content: [{ type: "text", text: await runtime.runPromise(Tools.remove(params)) }], details: undefined }
    }
  })
}
