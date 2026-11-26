import { NodeHttpServer } from "@effect/platform-node"
import { Effect, FiberMap, Layer, Queue, Result, Schema } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { type Extension, Thread } from "eld"
import { randomBytes } from "node:crypto"
import { createServer } from "node:http"
import * as Client from "./Client.ts"
import type * as Config from "./Config.ts"
import * as Inbound from "./Inbound.ts"
import * as Outbound from "./Outbound.ts"
import * as Sender from "./Sender.ts"
import * as Wire from "./Wire.ts"

type Answer = typeof Inbound.Decision.cases.Answer.Type

const decodeMessage = Schema.decodeUnknownOption(Wire.Message)

export const listen = Effect.fn("Listener.listen")(function*(config: Config.Config, eld: Extension.Eld) {
  const client = yield* Client.make(config)
  const send = yield* Sender.make(config, client.send)

  yield* client.ping

  const secret = randomBytes(24).toString("hex")
  const prefix = `http://127.0.0.1:${config.port}/eld/`
  const mailboxes = new Map<Thread.Name, Queue.Queue<Answer>>()
  const workers = yield* FiberMap.make<Thread.Name>()

  const answer = Effect.fn("Listener.answer")(function*(thread: Thread.Name, batch: ReadonlyArray<Answer>) {
    const last = batch.at(-1)

    if (last === undefined) return

    const text = Thread.Text.make(batch.map((each) => each.text).join("\n"))
    const reply = yield* Effect.result(eld.turn(thread, text))

    yield* Result.match(reply, {
      onSuccess: (said) => (said === "" ? Effect.void : send(last.chat, said)),
      onFailure: (error) =>
        Effect.logError("couldn't answer a text").pipe(
          Effect.annotateLogs({ thread, reason: error.message }),
          Effect.andThen(send(last.chat, Outbound.Notice.make(`eld couldn't answer that: ${error.message}`)))
        )
    }).pipe(
      Effect.catch((error) =>
        Effect.logError("couldn't send a reply").pipe(Effect.annotateLogs({ thread, reason: error.message }))
      )
    )
  })

  const work = (thread: Thread.Name, mailbox: Queue.Queue<Answer>) =>
    Queue.takeAll(mailbox).pipe(Effect.flatMap((batch) => answer(thread, batch)), Effect.forever)

  const deliver = Effect.fn("Listener.deliver")(function*(next: Answer) {
    const mailbox = mailboxes.get(next.thread) ?? (yield* Queue.unbounded<Answer>())

    mailboxes.set(next.thread, mailbox)
    yield* Queue.offer(mailbox, next)
    yield* FiberMap.run(workers, next.thread, work(next.thread, mailbox), { onlyIfMissing: true })
  })

  const receive = Effect.gen(function*() {
    const event = yield* HttpServerRequest.schemaBodyJson(Wire.Event)
    const decision = Inbound.decide(event.type, decodeMessage(event.data), config.allow)

    yield* Inbound.Decision.match(decision, {
      Ignore: ({ why }) => Effect.logDebug("text ignored").pipe(Effect.annotateLogs({ why: Inbound.describe(why) })),
      Answer: (next) =>
        Effect.logInfo("text received").pipe(
          Effect.annotateLogs({ thread: next.thread }),
          Effect.andThen(deliver(next))
        )
    })

    return HttpServerResponse.empty({ status: 204 })
  }).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 400 })))

  const server = HttpRouter.serve(HttpRouter.add("POST", `/eld/${secret}`, receive), { disableLogger: true }).pipe(
    Layer.provide(NodeHttpServer.layer(createServer, { port: config.port, host: "127.0.0.1" }))
  )

  yield* Layer.build(server)

  const stale = (yield* client.webhooks).filter((webhook) => webhook.url.startsWith(prefix))

  yield* Effect.forEach(stale, client.remove, { discard: true })
  yield* Effect.acquireRelease(
    client.register(Wire.WebhookUrl.make(`${prefix}${secret}`)),
    (webhook) => client.remove(webhook).pipe(Effect.ignore)
  )
  yield* Effect.logInfo("listening for texts")

  return yield* Effect.never
})
