import { NodeHttpServer } from "@effect/platform-node"
import { Clock, Effect, FiberMap, Layer, Option, Queue, Ref, Result, Schema, Semaphore } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { type Extension, Thread, Time } from "eld"
import { Home } from "eld/Home"
import { randomBytes } from "node:crypto"
import { createServer } from "node:http"
import * as Client from "./Client.ts"
import type * as Config from "./Config.ts"
import * as Inbound from "./Inbound.ts"
import * as Outbound from "./Outbound.ts"
import * as Seen from "./Seen.ts"
import * as Sender from "./Sender.ts"
import * as Trace from "./Trace.ts"
import * as Wire from "./Wire.ts"

type Answer = typeof Inbound.Decision.cases.Answer.Type

interface Arrived {
  readonly chat: Wire.ChatGuid
  readonly thread: Thread.Name
  readonly message: Thread.Message
}

const decodeMessage = Schema.decodeUnknownOption(Wire.Message)

export const listen = Effect.fn("Listener.listen")(function*(config: Config.Config, eld: Extension.Eld) {
  const home = yield* Home
  const client = yield* Client.make(config)
  const send = yield* Sender.make(config, client.send)

  yield* client.ping

  const secret = randomBytes(24).toString("hex")
  const prefix = `http://127.0.0.1:${config.port}/eld/`
  const mailboxes = new Map<Thread.Name, Queue.Queue<Arrived>>()
  const workers = yield* FiberMap.make<Thread.Name>()

  const sendTrace = (thread: Thread.Name, chat: Wire.ChatGuid) => (bubble: Trace.Text) =>
    send(chat, bubble).pipe(
      Effect.catch((error) =>
        Effect.logWarning("couldn't send a trace update").pipe(
          Effect.annotateLogs({ thread, reason: error.message })
        )
      )
    )

  const runTurn = (thread: Thread.Name, chat: Wire.ChatGuid, message: Thread.Message) =>
    config.trace
      ? Effect.scoped(
        Effect.gen(function*() {
          const trace = yield* Trace.watch(home.cwd, sendTrace(thread, chat))
          const reply = yield* Effect.result(eld.turn(thread, message, Option.some(trace.observe)))

          yield* Result.isSuccess(reply) ? trace.finish : trace.discard

          return reply
        })
      )
      : Effect.result(eld.turn(thread, message, Option.none()))

  const answer = Effect.fn("Listener.answer")(function*(thread: Thread.Name, batch: ReadonlyArray<Arrived>) {
    const last = batch.at(-1)

    if (last === undefined) return

    const message: Thread.Message = {
      text: Thread.Text.make(batch.map((each) => each.message.text).join("\n")),
      images: batch.flatMap((each) => each.message.images)
    }

    const reply = yield* runTurn(thread, last.chat, message)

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

  const work = (thread: Thread.Name, mailbox: Queue.Queue<Arrived>) =>
    Queue.takeAll(mailbox).pipe(Effect.flatMap((batch) => answer(thread, batch)), Effect.forever)

  const lookUp = (guid: Wire.MessageGuid) =>
    client.find(guid).pipe(
      Effect.asSome,
      Effect.catch((error) =>
        Effect.logWarning("couldn't find the message a text points to").pipe(
          Effect.annotateLogs({ reason: error.message }),
          Effect.as(Option.none<Wire.Message>())
        )
      )
    )

  const downloadOne = Effect.fn("Listener.downloadOne")(function*(attachment: Wire.Attachment) {
    if (!Inbound.withinLimit(attachment)) {
      yield* Effect.logWarning("skipped an image that was too large")

      return Option.none<Thread.Image>()
    }

    return yield* client.attachment(attachment.guid).pipe(
      Effect.flatMap(({ bytes, contentType }) => {
        const decoded = Inbound.decodeImage(bytes, contentType, attachment)

        if (Option.isSome(decoded)) return Effect.succeed(decoded)

        return Effect.logWarning("couldn't read a downloaded image").pipe(Effect.as(Option.none<Thread.Image>()))
      }),
      Effect.catch((error) =>
        Effect.logWarning("couldn't download an image").pipe(
          Effect.annotateLogs({ reason: error.message }),
          Effect.as(Option.none<Thread.Image>())
        )
      )
    )
  })

  const arrived = Effect.fn("Listener.arrived")(function*(decided: Answer) {
    const to = yield* Option.match(Inbound.original(decided.said), {
      onNone: () => Effect.succeedNone,
      onSome: lookUp
    })

    const downloaded = (yield* Effect.forEach(Inbound.attachments(decided.said), downloadOne, { concurrency: 4 }))
      .flatMap(Option.toArray)

    return { chat: decided.chat, thread: decided.thread, message: Inbound.message(decided.said, to, downloaded) }
  })

  const deliver = Effect.fn("Listener.deliver")(function*(decided: Answer) {
    const next = yield* arrived(decided)

    if (yield* eld.steer(next.thread, next.message)) return

    const mailbox = mailboxes.get(next.thread) ?? (yield* Queue.unbounded<Arrived>())

    mailboxes.set(next.thread, mailbox)
    yield* Queue.offer(mailbox, next)
    yield* FiberMap.run(workers, next.thread, work(next.thread, mailbox), { onlyIfMissing: true })
  })

  const handled = new Set<string>()

  const latest = yield* Ref.make(
    Option.getOrElse(Option.map(yield* Seen.read(eld.storage), ({ after }) => after), () => Time.EpochMillis.make(0))
  )

  const writing = yield* Semaphore.make(1)

  const moveTo = (at: Time.EpochMillis) =>
    writing.withPermits(1)(Effect.gen(function*() {
      if (at <= (yield* Ref.get(latest))) return

      yield* Ref.set(latest, at)
      yield* Seen.write(eld.storage, { after: at })
    }))

  const advance = (message: Wire.Message) =>
    Option.match(Option.fromNullishOr(message.dateCreated), {
      onNone: () => Effect.void,
      onSome: (at) => moveTo(Time.EpochMillis.make(at))
    })

  const handle = Effect.fn("Listener.handle")(
    function*(type: Wire.Event["type"], message: Option.Option<Wire.Message>) {
      if (Option.isSome(message)) {
        if (handled.has(message.value.guid)) return

        handled.add(message.value.guid)
      }

      yield* Inbound.Decision.match(Inbound.decide(type, message, config.allow), {
        Ignore: ({ why }) => Effect.logDebug("text ignored").pipe(Effect.annotateLogs({ why: Inbound.describe(why) })),
        Answer: (next) =>
          Effect.logInfo("text received").pipe(
            Effect.annotateLogs({ thread: next.thread }),
            Effect.andThen(deliver(next))
          )
      })

      if (Option.isSome(message)) yield* advance(message.value)
    }
  )

  const receive = Effect.gen(function*() {
    const event = yield* HttpServerRequest.schemaBodyJson(Wire.Event)

    yield* handle(event.type, decodeMessage(event.data))

    return HttpServerResponse.empty({ status: 204 })
  }).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 400 })))

  const catchUp = Effect.fn("Listener.catchUp")(function*() {
    const now = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

    yield* Seen.CatchUp.match(Seen.plan(yield* Seen.read(eld.storage), now), {
      First: () => moveTo(now),
      From: ({ after, skipBefore }) =>
        Effect.gen(function*() {
          const found = (yield* client.since(after)).flatMap((each) => Option.toArray(decodeMessage(each)))
          const recent = found.filter((message) => (message.dateCreated ?? now) >= skipBefore)

          if (recent.length < found.length) {
            yield* Effect.logInfo("skipped texts older than a day").pipe(
              Effect.annotateLogs({ count: found.length - recent.length })
            )
          }

          yield* Effect.forEach(recent, (message) => handle(Wire.EventType.make("new-message"), Option.some(message)), {
            discard: true
          })
          yield* Effect.forEach(found.filter((message) => !recent.includes(message)), advance, { discard: true })
        })
    })
  })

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
  yield* catchUp().pipe(
    Effect.catch((error) =>
      Effect.logError("couldn't catch up on missed texts").pipe(Effect.annotateLogs({ reason: error.message }))
    )
  )

  return yield* Effect.never
})
