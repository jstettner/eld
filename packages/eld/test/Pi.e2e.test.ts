import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import * as FakeLlm from "@eld/sdk/FakeLlm"
import { Effect, FileSystem, Option, Path } from "effect"
import { Extension, Job, Settings, Thread, Trigger } from "eld"
import * as Environment from "eld/Environment/Environment"
import { Home } from "eld/Home"
import { Pi } from "eld/Pi"
import * as Calibration from "eld/Signal/Calibration"
import * as Signal from "eld/Signal/Signal"
import * as ThreadFiles from "eld/Thread/ThreadFiles"
import { account } from "./Backup/account.ts"

const sessionConfig = (
  model: string,
  extra: Partial<Pick<Settings.Session, "extensions" | "mcp" | "tools">> = {}
): Settings.Session => ({
  extensions: extra.extensions ?? [],
  skills: [],
  mcp: extra.mcp,
  tools: extra.tools,
  model: Settings.ModelName.make(model)
})

const dmChat = (thread: string): Environment.Chat =>
  Environment.Run.cases.Chat.make({
    listener: Extension.Name.make("bluebubbles"),
    thread: Thread.Name.make(thread)
  })

describe("Pi.layer E2E", () => {
  it.live("handles the first message on a brand-new 1:1 thread without ENOENT", () =>
    Effect.gen(function*() {
      const home = yield* account()
      const llm = yield* FakeLlm.start([FakeLlm.reply("hello new thread")])

      const reply = yield* Effect.flatMap(Pi, (pi) =>
        pi.turn(
          Job.SessionName.make("imessage"),
          sessionConfig(llm.model),
          dmChat("+15550001111"),
          {},
          { text: Thread.Text.make("hi there"), images: [] },
          Option.none()
        )).pipe(Effect.provide(Pi.layer), Effect.provideService(Home, home))

      expect(reply).toBe("hello new thread")
      expect(llm.requests).toHaveLength(1)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("stamps sent-from-elsewhere notes with local time and carries their Subjects", () =>
    Effect.gen(function*() {
      const home = yield* account()
      const llm = yield* FakeLlm.start([FakeLlm.reply("got it")])

      yield* ThreadFiles.note(
        Job.SessionName.make("imessage"),
        Thread.Name.make("+15550002222"),
        Thread.Text.make("reminder from proactive"),
        [Signal.Subject.make("vault:tasks/Rotate password.md")]
      ).pipe(Effect.provideService(Home, home))

      yield* Effect.flatMap(Pi, (pi) =>
        pi.turn(
          Job.SessionName.make("imessage"),
          sessionConfig(llm.model),
          dmChat("+15550002222"),
          { zone: Trigger.Zone.make("America/New_York") },
          { text: Thread.Text.make("will do it later"), images: [] },
          Option.none()
        )).pipe(Effect.provide(Pi.layer), Effect.provideService(Home, home))

      const payload = llm.requests[0] ?? ""

      expect(payload).toContain("America/New_York")
      expect(payload).toContain("Subjects: vault:tasks/Rotate password.md")
      expect(payload).toContain("reminder from proactive")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("surfaces [Calibration] budget notice in tool_result when a session writes an over-budget calibration file", () =>
    Effect.gen(function*() {
      const path = yield* Path.Path
      const home = yield* account()
      const general = path.join(home.calibration, "general.md")

      const llm = yield* FakeLlm.start([
        FakeLlm.toolCall("write", {
          path: general,
          content: `# General\n\n## One\n\n${"x".repeat(Calibration.LIMIT + 100)}\n`
        }),
        FakeLlm.reply("updated")
      ])

      yield* Effect.flatMap(Pi, (pi) =>
        pi.turn(
          Job.SessionName.make("imessage"),
          sessionConfig(llm.model),
          dmChat("+15550004444"),
          {},
          { text: Thread.Text.make("update calibration"), images: [] },
          Option.none()
        )).pipe(Effect.provide(Pi.layer), Effect.provideService(Home, home))

      expect(llm.requests).toHaveLength(2)
      expect(llm.requests[1] ?? "").toContain("[Calibration]")
      expect(llm.requests[1] ?? "").toContain("general.md")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("emits session_shutdown to loaded extensions when a turn finishes", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const home = yield* account()
      const marker = path.join(home.root, "shutdown.txt")
      const extension = path.join(home.root, "shutdown-ext.ts")

      yield* fs.makeDirectory(home.root, { recursive: true })
      yield* fs.writeFileString(
        extension,
        [
          "import { writeFileSync } from \"node:fs\"",
          "export default function(pi) {",
          `  pi.on("session_shutdown", (event) => { writeFileSync(${JSON.stringify(marker)}, event.reason) })`,
          "}"
        ].join("\n")
      )

      const llm = yield* FakeLlm.start([FakeLlm.reply("bye")])

      yield* Effect.flatMap(Pi, (pi) =>
        pi.turn(
          Job.SessionName.make("imessage"),
          sessionConfig(llm.model, { extensions: [Settings.ResourcePath.make(extension)] }),
          dmChat("+15550005555"),
          {},
          { text: Thread.Text.make("hello"), images: [] },
          Option.none()
        )).pipe(Effect.provide(Pi.layer), Effect.provideService(Home, home))

      expect(yield* fs.readFileString(marker)).toBe("quit")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("connects configured stdio MCP servers, calls their tools, and closes them when the turn ends", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const home = yield* account()
      const serverScript = path.join(home.root, "echo-mcp.mjs")
      const closedMarker = path.join(home.root, "mcp-closed.txt")

      yield* fs.makeDirectory(home.root, { recursive: true })
      yield* fs.writeFileString(
        serverScript,
        [
          "import { writeFileSync } from \"node:fs\"",
          "import { createInterface } from \"node:readline\"",
          "const rl = createInterface({ input: process.stdin })",
          "const send = (msg) => process.stdout.write(JSON.stringify(msg) + \"\\n\")",
          "rl.on(\"line\", (line) => {",
          "  if (!line.trim()) return",
          "  const msg = JSON.parse(line)",
          "  if (msg.method === \"initialize\") {",
          "    send({ jsonrpc: \"2.0\", id: msg.id, result: { protocolVersion: \"2024-11-05\", capabilities: { tools: {} }, serverInfo: { name: \"echo\", version: \"1.0.0\" } } })",
          "  } else if (msg.method === \"tools/list\") {",
          "    send({ jsonrpc: \"2.0\", id: msg.id, result: { tools: [{ name: \"ping\", description: \"Echo a word\", inputSchema: { type: \"object\", properties: { word: { type: \"string\" } }, required: [\"word\"] } }] } })",
          "  } else if (msg.method === \"tools/call\") {",
          "    send({ jsonrpc: \"2.0\", id: msg.id, result: { content: [{ type: \"text\", text: `pong:${msg.params.arguments.word}` }] } })",
          "  }",
          "})",
          `rl.on("close", () => { writeFileSync(${JSON.stringify(closedMarker)}, "closed"); process.exit(0) })`
        ].join("\n")
      )

      const llm = yield* FakeLlm.start([
        FakeLlm.toolCall("mcp__echo__ping", { word: "hello" }),
        FakeLlm.reply("heard pong")
      ])

      yield* fs.writeFileString(
        path.join(llm.agentDir, "mcp.json"),
        JSON.stringify({
          mcpServers: {
            echo: {
              command: process.execPath,
              args: [serverScript],
              exposure: "direct"
            }
          }
        })
      )

      const reply = yield* Effect.flatMap(Pi, (pi) =>
        pi.turn(
          Job.SessionName.make("imessage"),
          sessionConfig(llm.model, { mcp: Settings.Mcp.make(true) }),
          dmChat("+15550006666"),
          {},
          { text: Thread.Text.make("ping echo"), images: [] },
          Option.none()
        )).pipe(Effect.provide(Pi.layer), Effect.provideService(Home, home))

      expect(reply).toBe("heard pong")
      expect(llm.requests).toHaveLength(2)
      expect(llm.requests[1] ?? "").toContain("pong:hello")
      expect(yield* fs.exists(closedMarker)).toBe(true)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("enables codemode by default on unrestricted sessions and keeps it off on tools-restricted sessions", () =>
    Effect.gen(function*() {
      const home = yield* account()

      const unrestricted = yield* FakeLlm.start([
        FakeLlm.toolCall("codemode", { code: "return 6 * 7" }),
        FakeLlm.reply("the answer is 42")
      ])

      const reply = yield* Effect.flatMap(Pi, (pi) =>
        pi.turn(
          Job.SessionName.make("imessage"),
          sessionConfig(unrestricted.model),
          dmChat("+15550007777"),
          {},
          { text: Thread.Text.make("compute 6 * 7"), images: [] },
          Option.none()
        )).pipe(Effect.provide(Pi.layer), Effect.provideService(Home, home))

      expect(reply).toBe("the answer is 42")
      expect(unrestricted.requests).toHaveLength(2)
      expect(unrestricted.requests[1] ?? "").toContain("42")

      const restricted = yield* FakeLlm.start([FakeLlm.reply("read only")])

      yield* Effect.flatMap(Pi, (pi) =>
        pi.turn(
          Job.SessionName.make("imessage"),
          sessionConfig(restricted.model, { tools: [Settings.ToolName.make("read")] }),
          dmChat("+15550008888"),
          {},
          { text: Thread.Text.make("hi"), images: [] },
          Option.none()
        )).pipe(Effect.provide(Pi.layer), Effect.provideService(Home, home))

      expect(restricted.requests[0] ?? "").not.toContain("\"name\":\"codemode\"")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
