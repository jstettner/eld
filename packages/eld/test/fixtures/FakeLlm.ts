import { Effect, FileSystem, Option, Path, Schema } from "effect"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"

const ToolName = Schema.NonEmptyString.pipe(Schema.brand("FakeToolName"))

const ToolArgs = Schema.String.pipe(Schema.brand("FakeToolArgs"))

const ReplyText = Schema.String.pipe(Schema.brand("FakeReplyText"))

const Port = Schema.Int.pipe(Schema.brand("FakeServerPort"))

const decodeAddress = Schema.decodeUnknownOption(Schema.Struct({ port: Port }))

const Step = Schema.TaggedUnion({
  ToolCall: { name: ToolName, argsJson: ToolArgs },
  Text: { text: ReplyText }
}).annotate({ identifier: "FakeLlmStep" })

export type ScriptedStep = typeof Step.Type

export const toolCall = (name: string, args: Readonly<Record<string, string>>): ScriptedStep =>
  Step.cases.ToolCall.make({ name: ToolName.make(name), argsJson: ToolArgs.make(JSON.stringify(args)) })

export const reply = (text: string): ScriptedStep => Step.cases.Text.make({ text: ReplyText.make(text) })

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Array<Buffer> = []

    req.on("data", (chunk: Buffer) => chunks.push(chunk))
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
    req.on("error", reject)
  })

const writeSse = (res: ServerResponse, step: ScriptedStep, index: number) => {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" })

  const id = `chatcmpl-${index}`

  Step.match(step, {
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

      res.write(`data: ${JSON.stringify(first)}\n\n`)
      res.write(`data: ${JSON.stringify(done)}\n\n`)
      res.end("data: [DONE]\n\n")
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

      res.write(`data: ${JSON.stringify(chunk)}\n\n`)
      res.write(`data: ${JSON.stringify(done)}\n\n`)
      res.end("data: [DONE]\n\n")
    }
  })
}

export const start = Effect.fn("FakeLlm.start")(function*(steps: ReadonlyArray<ScriptedStep>) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const agentDir = yield* fs.makeTempDirectoryScoped({ prefix: "fake-llm-agent-" })
  const requests: Array<string> = []
  let cursor = 0

  const server = yield* Effect.acquireRelease(
    Effect.promise(() =>
      new Promise<{ readonly port: number; readonly close: () => Promise<void> }>((resolve, reject) => {
        const http = createServer(async (req, res) => {
          const body = await readBody(req)

          requests.push(body)

          const step = steps[cursor] ?? reply("done")

          cursor += 1
          writeSse(res, step, cursor)
        })

        http.on("error", reject)
        http.listen(0, "127.0.0.1", () => {
          const address = decodeAddress(http.address())

          if (Option.isNone(address)) {
            reject(new Error("expected TCP address"))

            return
          }

          resolve({
            port: address.value.port,
            close: () => new Promise<void>((done) => http.close(() => done()))
          })
        })
      })
    ),
    ({ close }) => Effect.promise(close)
  )

  const models = {
    providers: {
      fake: {
        baseUrl: `http://127.0.0.1:${server.port}/v1`,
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
