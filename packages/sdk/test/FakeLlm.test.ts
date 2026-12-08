import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import * as FakeLlm from "../src/FakeLlm.ts"

describe("FakeLlm.start", () => {
  it.live("serves scripted tool-call and text SSE steps, records requests, and restores PI_CODING_AGENT_DIR on close", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const original = process.env["PI_CODING_AGENT_DIR"]

      yield* Effect.scoped(
        Effect.gen(function*() {
          const llm = yield* FakeLlm.start([
            FakeLlm.toolCall("read", { path: "note.md" }),
            FakeLlm.reply("all done")
          ])

          expect(process.env["PI_CODING_AGENT_DIR"]).toBe(llm.agentDir)

          const rawModels = yield* fs.readFileString(path.join(llm.agentDir, "models.json"))
          const baseUrl = /"baseUrl":"([^"]+)"/.exec(rawModels)?.[1] ?? ""

          const first = yield* Effect.promise(() =>
            fetch(`${baseUrl}/chat/completions`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ messages: [{ role: "user", content: "step 1" }] })
            }).then((res) => res.text())
          )

          const second = yield* Effect.promise(() =>
            fetch(`${baseUrl}/chat/completions`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ messages: [{ role: "user", content: "step 2" }] })
            }).then((res) => res.text())
          )

          expect(first).toContain("\"name\":\"read\"")
          expect(first).toContain("\"finish_reason\":\"tool_calls\"")
          expect(second).toContain("all done")
          expect(second).toContain("\"finish_reason\":\"stop\"")
          expect(llm.requests).toHaveLength(2)
          expect(llm.requests[0]).toContain("step 1")
        })
      )

      expect(process.env["PI_CODING_AGENT_DIR"]).toBe(original)
    }).pipe(Effect.provide(NodeServices.layer)))
})
