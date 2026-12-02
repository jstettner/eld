import { describe, expect, it } from "@effect/vitest"
import { Effect, Fiber, Latch, Ref, type Schema } from "effect"
import { TestClock } from "effect/testing"
import { Settings, Thread } from "eld"
import { Directory } from "eld/Paths"
import * as Trace from "../src/Trace.ts"

const cwd = Directory.make("/home/eld")

const started = (id: string, tool: string, input: Schema.Json) =>
  Thread.TurnEvent.cases.ToolStarted.make({
    id: Thread.CallId.make(id),
    tool: Settings.ToolName.make(tool),
    input: Thread.ToolInput.make(input)
  })

const ended = (id: string, tool: string, ok: boolean) =>
  Thread.TurnEvent.cases.ToolEnded.make({
    id: Thread.CallId.make(id),
    tool: Settings.ToolName.make(tool),
    ok: Thread.ToolOk.make(ok)
  })

describe("Trace", () => {
  it.effect("formats tool calls generically from tool name and common fields, skipping skill reads and failed calls", () =>
    Effect.gen(function*() {
      const sent = yield* Ref.make<ReadonlyArray<string>>([])

      const trace = yield* Trace.watch(cwd, (text) => Ref.update(sent, (all) => [...all, text]))

      trace.observe(started("s1", "read", { path: "/opt/eld/packages/eld/skills/eld/SKILL.md" }))
      trace.observe(started("s2", "read", { path: "/opt/eld/packages/ontology/skills/ontology/references/tasks.md" }))
      trace.observe(started("r1", "read", { path: "/home/eld/ontology/tasks/groceries.md" }))
      trace.observe(started("r2", "read", { path: "ontology/tasks/groceries.md" }))
      trace.observe(started("r3", "read", { path: "ontology/people/alex.md" }))
      trace.observe(started("r4", "read", { path: "ontology/people/sam.md" }))
      trace.observe(started("r5", "read", { path: "ontology/people/pat.md" }))
      trace.observe(started("e1", "edit", { path: "ontology/tasks/groceries.md" }))
      trace.observe(started("e2", "edit", { path: "/etc/hosts" }))
      trace.observe(ended("e2", "edit", false))
      trace.observe(started("w1", "write", { path: "ontology/notes/new.md" }))
      trace.observe(started("m1", "memory", { target: "user" }))
      trace.observe(started("ws1", "web_search", { queries: ["Fellow Ode Gen 2 price", "backup query"] }))
      trace.observe(started("fc1", "fetch_content", { url: "https://www.wirecutter.com/reviews/grinders" }))
      trace.observe(started("b1", "bash", {
        command: "eld-google calendar list --from 2026-04-20 --to 2026-04-27 --calendar primary\necho done"
      }))
      trace.observe(started("o1", "dream_start", {}))

      yield* trace.finish

      expect(yield* Ref.get(sent)).toEqual([[
        "> read ontology/tasks/groceries.md, ontology/people/alex.md, ontology/people/sam.md (+1 more)",
        "> edit ontology/tasks/groceries.md",
        "> write ontology/notes/new.md",
        "> memory user",
        "> web search \"Fellow Ode Gen 2 price\"",
        "> fetch content wirecutter.com",
        "> bash eld-google calendar list --from 2026-04-20 --to…",
        "> dream start"
      ].join("\n")])
    }).pipe(Effect.scoped))

  it.effect("sends nothing when a turn only reads skill files", () =>
    Effect.gen(function*() {
      const sent = yield* Ref.make<ReadonlyArray<string>>([])
      const trace = yield* Trace.watch(cwd, (text) => Ref.update(sent, (all) => [...all, text]))

      trace.observe(started("s1", "read", { path: "/home/eld/.eld/skills/custom/SKILL.md" }))

      yield* TestClock.adjust("10 seconds")
      yield* trace.finish

      expect(yield* Ref.get(sent)).toEqual([])
    }).pipe(Effect.scoped))

  it.effect("debounces mid-turn updates, spaces them by cooldown, and flushes leftovers on finish", () =>
    Effect.gen(function*() {
      const sent = yield* Ref.make<ReadonlyArray<string>>([])
      const trace = yield* Trace.watch(cwd, (text) => Ref.update(sent, (all) => [...all, text]))

      trace.observe(started("r1", "read", { path: "ontology/people/sarah.md" }))
      yield* TestClock.adjust("1 second")
      trace.observe(started("r2", "read", { path: "ontology/companies/acme.md" }))
      yield* TestClock.adjust("1 second")

      expect(yield* Ref.get(sent)).toEqual([])

      yield* TestClock.adjust("1 second")

      expect(yield* Ref.get(sent)).toEqual(["> read ontology/people/sarah.md, ontology/companies/acme.md"])

      trace.observe(started("ws1", "web_search", { query: "Acme Corp news" }))
      yield* TestClock.adjust("5 seconds")

      expect(yield* Ref.get(sent)).toHaveLength(1)

      yield* TestClock.adjust("4 seconds")

      expect(yield* Ref.get(sent)).toEqual([
        "> read ontology/people/sarah.md, ontology/companies/acme.md",
        "> web search \"Acme Corp news\""
      ])

      trace.observe(started("e1", "edit", { path: "ontology/meetings/sarah.md" }))
      yield* trace.finish

      expect(yield* Ref.get(sent)).toEqual([
        "> read ontology/people/sarah.md, ontology/companies/acme.md",
        "> web search \"Acme Corp news\"",
        "> edit ontology/meetings/sarah.md"
      ])
    }).pipe(Effect.scoped))

  it.effect("omits leftover entries when discarded", () =>
    Effect.gen(function*() {
      const sent = yield* Ref.make<ReadonlyArray<string>>([])
      const trace = yield* Trace.watch(cwd, (text) => Ref.update(sent, (all) => [...all, text]))

      trace.observe(started("r1", "read", { path: "ontology/tasks/a.md" }))
      yield* trace.discard

      expect(yield* Ref.get(sent)).toEqual([])
    }).pipe(Effect.scoped))

  it.effect("waits for an in-flight mid-turn send before finish resolves and sends leftovers", () =>
    Effect.gen(function*() {
      const order = yield* Ref.make<ReadonlyArray<string>>([])
      const startedFirst = yield* Latch.make(false)
      const releaseFirst = yield* Latch.make(false)

      const trace = yield* Trace.watch(cwd, (text) =>
        Effect.gen(function*() {
          if (text.includes("read")) {
            yield* startedFirst.open
            yield* releaseFirst.await
          }

          yield* Ref.update(order, (all) => [...all, text])
        }))

      trace.observe(started("r1", "read", { path: "ontology/tasks/a.md" }))
      yield* TestClock.adjust("3 seconds")
      yield* startedFirst.await

      trace.observe(started("e1", "edit", { path: "ontology/tasks/a.md" }))

      const stopping = yield* Effect.forkChild(
        trace.finish.pipe(Effect.andThen(Ref.update(order, (all) => [...all, "reply"])))
      )

      yield* Effect.yieldNow
      expect(yield* Ref.get(order)).toEqual([])

      yield* releaseFirst.open
      yield* Fiber.join(stopping)

      expect(yield* Ref.get(order)).toEqual([
        "> read ontology/tasks/a.md",
        "> edit ontology/tasks/a.md",
        "reply"
      ])
    }).pipe(Effect.scoped))
})
