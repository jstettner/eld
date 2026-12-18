import { NodeHttpServer } from "@effect/platform-node"
import { Context, Effect, FileSystem, Layer, Path, Schema } from "effect"
import { HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
import { createServer } from "node:http"

const ToolName = Schema.NonEmptyString.pipe(Schema.brand("FakeToolName"))

const ToolArgs = Schema.String.pipe(Schema.brand("FakeToolArgs"))

const ReplyText = Schema.String.pipe(Schema.brand("FakeReplyText"))

const Step = Schema.TaggedUnion({
  ToolCall: { name: ToolName, argsJson: ToolArgs },
  Text: { text: ReplyText }
}).annotate({ identifier: "FakeLlmStep" })

export type ScriptedStep = typeof Step.Type

export const toolCall = (name: string, args: Readonly<Record<string, string>>): ScriptedStep =>
  Step.cases.ToolCall.make({ name: ToolName.make(name), argsJson: ToolArgs.make(JSON.stringify(args)) })

export const reply = (text: string): ScriptedStep => Step.cases.Text.make({ text: ReplyText.make(text) })

const sseBody = (step: ScriptedStep, index: number): string => {
  const id = `chatcmpl-${index}`

  return Step.match(step, {
    ToolCall: ({ name, argsJson }) => {
      const first = {
        id,
        object: "chat.completion.chunk",
        created: 1,
        model: "scripted",
        choices: [{
          index: 0,
          delta: {
            role: "assistant",
            tool_calls: [{
              index: 0,
              id: `call_${index}`,
              type: "function",
              function: { name, arguments: argsJson }
            }]
          },
          finish_reason: null
        }]
      }

      const done = {
        id,
        object: "chat.completion.chunk",
        created: 1,
        model: "scripted",
        choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }]
      }

      return `data: ${JSON.stringify(first)}\n\ndata: ${JSON.stringify(done)}\n\ndata: [DONE]\n\n`
    },
    Text: ({ text }) => {
      const chunk = {
        id,
        object: "chat.completion.chunk",
        created: 1,
        model: "scripted",
        choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }]
      }

      const done = {
        id,
        object: "chat.completion.chunk",
        created: 1,
        model: "scripted",
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }]
      }

      return `data: ${JSON.stringify(chunk)}\n\ndata: ${JSON.stringify(done)}\n\ndata: [DONE]\n\n`
    }
  })
}

export const start = Effect.fn("FakeLlm.start")(function*(steps: ReadonlyArray<ScriptedStep>) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const agentDir = yield* fs.makeTempDirectoryScoped({ prefix: "fake-llm-agent-" })
  const requests: Array<string> = []
  let cursor = 0

  const serverContext = yield* Layer.build(NodeHttpServer.layer(createServer, { port: 0, host: "127.0.0.1" })).pipe(
    Effect.orDie
  )

  const server = Context.get(serverContext, HttpServer.HttpServer)

  const handle = Effect.gen(function*() {
    const request = yield* HttpServerRequest.HttpServerRequest
    const body = yield* request.text

    requests.push(body)

    const step = steps[cursor] ?? reply("done")

    cursor += 1

    return HttpServerResponse.text(sseBody(step, cursor), {
      contentType: "text/event-stream",
      headers: { "cache-control": "no-cache" }
    })
  })

  yield* server.serve(handle)

  const models = {
    providers: {
      fake: {
        baseUrl: `${HttpServer.formatAddress(server.address)}/v1`,
        api: "openai-completions",
        apiKey: "test",
        models: [{
          id: "scripted",
          name: "Scripted",
          reasoning: false,
          input: ["text"],
          contextWindow: 128000,
          maxTokens: 4096
        }]
      }
    }
  }

  yield* fs.writeFileString(path.join(agentDir, "models.json"), JSON.stringify(models))

  yield* Effect.acquireRelease(
    Effect.sync(() => {
      const previous = process.env["PI_CODING_AGENT_DIR"]

      process.env["PI_CODING_AGENT_DIR"] = agentDir

      return previous
    }),
    (previous) =>
      Effect.sync(() => {
        if (previous === undefined) {
          delete process.env["PI_CODING_AGENT_DIR"]
        } else {
          process.env["PI_CODING_AGENT_DIR"] = previous
        }
      })
  )

  return {
    agentDir,
    model: "fake/scripted",
    requests
  }
})
