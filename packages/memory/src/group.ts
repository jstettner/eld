import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { Effect, Layer, Result } from "effect"
import { Extension } from "eld"
import { Home } from "eld/Home"
import { Directory } from "eld/Paths"
import { resolve } from "node:path"
import { Type } from "typebox"
import * as Memory from "./Memory.ts"
import * as MemoryFiles from "./MemoryFiles.ts"
import * as Wire from "./Wire.ts"

const services = Home.layer.pipe(Layer.provideMerge(NodeServices.layer))

const snapshot = (dir: Directory) =>
  Effect.all({
    group: MemoryFiles.readAt(dir, "group"),
    memory: MemoryFiles.read("memory"),
    user: MemoryFiles.read("user")
  }).pipe(Effect.map(({ group, memory, user }) => Memory.groupSection(group, memory, user)))

const DESCRIPTION = [
  "Save durable facts about this group chat that survive across sessions. Group memory is in every future session's prompt for this chat, so keep entries compact and high-signal.",
  "HOW: make all your changes in one call, as an `operations` list. The list applies together and the size limit is checked on the result, so one call can remove or shorten stale entries and add new ones.",
  "WHEN: only durable facts relevant to this group chat (participants, ongoing shared context, standing group conventions). The owner's profile and personal notes shown in your prompt are read-only here; this tool writes only to this chat's `MEMORY.md`.",
  "IF FULL: a change that goes over the limit is refused with the current entries shown. Retry as one call that removes or shortens enough entries and adds the new one.",
  "SKIP: trivial or easily rediscovered facts, raw data, task progress, and anything secret."
].join("\n\n")

export default function(pi: ExtensionAPI) {
  const runtime = Extension.runtime(pi, services)

  let section = ""

  pi.on("session_start", async (_event, ctx) => {
    section = await runtime.runPromise(snapshot(Directory.make(resolve(ctx.cwd))))
  })

  pi.on("before_agent_start", (event) => {
    if (section !== "") event.systemPromptOptions.sections["memory"] = section
  })

  pi.registerTool({
    name: "memory",
    label: "Memory",
    description: DESCRIPTION,
    parameters: Type.Object({
      operations: Type.Array(
        Type.Object({
          action: Type.Union([Type.Literal("add"), Type.Literal("patch"), Type.Literal("remove")]),
          content: Type.Optional(
            Type.String({ description: "For `add`, the new entry. For `patch`, the text that replaces `old_text`." })
          ),
          old_text: Type.Optional(
            Type.String({
              description:
                "For `patch` and `remove`: text from one entry. `patch` replaces exactly this span; `remove` deletes the whole entry."
            })
          )
        }, { additionalProperties: false }),
        { description: "Changes applied together, checked against the size limit as a whole." }
      )
    }, { additionalProperties: false }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const call = Wire.decodeGroupCall(params)

      if (Result.isFailure(call)) throw new Error(call.failure.message)

      const operations = Wire.operations(call.success)

      if (Result.isFailure(operations)) throw new Error(operations.failure)

      const dir = Directory.make(resolve(ctx.cwd))

      const outcome = await runtime.runPromise(
        MemoryFiles.updateAt(dir, "group", operations.success).pipe(
          Effect.map((entries) => ({
            isError: false,
            text: `Saved. ${Memory.file("group")} is at ${Memory.used(entries)}/${Memory.limit("group")} chars.`
          })),
          Effect.catchTag("MemoryError", (error) =>
            MemoryFiles.readAt(dir, "group").pipe(
              Effect.map((entries) => ({
                isError: true,
                text: `${error.message}\n\nCurrent entries:\n${Memory.render(entries)}`
              }))
            ))
        )
      )

      return { content: [{ type: "text", text: outcome.text }], details: undefined, isError: outcome.isError }
    }
  })
}
