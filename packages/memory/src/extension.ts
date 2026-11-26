import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { Effect, Layer, ManagedRuntime, Result, Schema } from "effect"
import { Home } from "eld/Home"
import { Type } from "typebox"
import * as Memory from "./Memory.ts"
import * as MemoryFiles from "./MemoryFiles.ts"
import * as Wire from "./Wire.ts"

const services = Home.layer.pipe(Layer.provideMerge(NodeServices.layer))

const runtime = ManagedRuntime.make(services)

const snapshot = Effect.all({ memory: MemoryFiles.read("memory"), user: MemoryFiles.read("user") }).pipe(
  Effect.map(({ memory, user }) => Memory.section(memory, user))
)

const decodeCall = Schema.decodeUnknownResult(Wire.Call)

const DESCRIPTION = [
  "Save durable facts that survive across sessions. Memory is in every future session's prompt, so keep entries compact and high-signal.",
  "HOW: make all your changes to one target in one call, as an `operations` list. The list applies together and the size limit is checked on the result, so one call can remove or shorten stale entries and add new ones.",
  "WHEN: only facts that apply to every session whatever the task: who the user is, stable facts about your environment, standing conventions. Anything that matters only to some tasks belongs where those tasks look, such as a note or a skill.",
  "TARGETS: `user` is who the user is (name, role, preferences, style). `memory` is your own notes (environment, conventions, tool quirks, lessons).",
  "IF FULL: a change that goes over the limit is refused with the current entries shown. Retry as one call that removes or shortens enough entries and adds the new one.",
  "SKIP: trivial or easily rediscovered facts, raw data, task progress, and anything secret."
].join("\n\n")

export default function(pi: ExtensionAPI) {
  pi.on("session_shutdown", () => runtime.dispose())

  let section = ""

  pi.on("session_start", async () => {
    section = await runtime.runPromise(snapshot)
  })

  pi.on("before_agent_start", (event) => {
    if (section !== "") event.systemPromptOptions.sections["memory"] = section
  })

  pi.registerTool({
    name: "memory",
    label: "Memory",
    description: DESCRIPTION,
    parameters: Type.Object({
      target: Type.Union([Type.Literal("memory"), Type.Literal("user")], {
        description: "`user` for who the user is, `memory` for your own notes"
      }),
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
    }),
    async execute(_id, params) {
      const call = decodeCall(params)

      if (Result.isFailure(call)) throw new Error(call.failure.message)

      const operations = Wire.operations(call.success)

      if (Result.isFailure(operations)) throw new Error(operations.failure)

      const target = call.success.target

      const outcome = await runtime.runPromise(
        MemoryFiles.update(target, operations.success).pipe(
          Effect.map((entries) => ({
            isError: false,
            text: `Saved. ${Memory.file(target)} is at ${Memory.used(entries)}/${Memory.limit(target)} chars.`
          })),
          Effect.catchTag("MemoryError", (error) =>
            MemoryFiles.read(target).pipe(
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
