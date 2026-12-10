import { NodeHttpServer } from "@effect/platform-node"
import { Clock, Effect, FiberMap, Layer, Option, Queue, Ref, Result, Schema, Semaphore } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { Extension, type Job, type Settings, Thread, Time } from "eld"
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

type Direct = typeof Inbound.Decision.cases.Direct.Type

type GroupCandidate = typeof Inbound.Decision.cases.Group.Type

type GroupAnswer = typeof Inbound.GroupDecision.cases.Answer.Type

interface DirectArrived {
  readonly target: Outbound.Target
  readonly thread: Thread.Name
  readonly message: Thread.Message
}

interface GroupArrived {
  readonly session: Job.SessionName
  readonly target: Outbound.Target
  readonly thread: Thread.Name
  readonly members: ReadonlyArray<Settings.PersonName>
  readonly message: Thread.Message
  readonly commands: Thread.Commands
}

const decodeMessage = Schema.decodeUnknownOption(Wire.Message)

export const listen = Effect.fn("Listener.listen")(function*(config: Config.Config, eld: Extension.Eld) {
  const home = yield* Home
  const client = yield* Client.make(config)
  const send = yield* Sender.make(config, client.send)

  yield* client.ping

  const secret = randomBytes(24).toString("hex")
  const prefix = `http://127.0.0.1:${config.port}/eld/`
  const directMailboxes = new Map<Thread.Name, Queue.Queue<DirectArrived>>()
  const groupMailboxes = new Map<Thread.Name, Queue.Queue<GroupArrived>>()
  const directWorkers = yield* FiberMap.make<Thread.Name>()
  const groupWorkers = yield* FiberMap.make<Thread.Name>()

  const sendTrace = (thread: Thread.Name, target: Outbound.Target) => (bubble: Trace.Text) =>
    send(target, bubble).pipe(
      Effect.catch((error) =>
        Effect.logWarning("couldn't send a trace update").pipe(
          Effect.annotateLogs({ thread, reason: error.message })
        )
      )
    )

  const runDirectTurn = (thread: Thread.Name, target: Outbound.Target, message: Thread.Message) =>
    config.trace
      ? Effect.scoped(
        Effect.gen(function*() {
          const trace = yield* Trace.watch(home.cwd, sendTrace(thread, target))

          const reply = yield* Effect.result(
            eld.turn({
              session: config.session,
              thread,
              message,
              commands: "allowed",
              context: Option.none(),
              onEvent: Option.some(trace.observe)
            })
          )

          yield* Result.isSuccess(reply) ? trace.finish : trace.discard

          return reply
        })
      )
      : Effect.result(
        eld.turn({
          session: config.session,
          thread,
          message,
          commands: "allowed",
          context: Option.none(),
          onEvent: Option.none()
        })
      )

  const deliverReply = (thread: Thread.Name, target: Outbound.Target, reply: Result.Result<Thread.Reply, Error>) =>
    Result.match(reply, {
      onSuccess: (said) => (said === "" ? Effect.void : send(target, said)),
      onFailure: (error) =>
        Effect.logError("couldn't answer a text").pipe(
          Effect.annotateLogs({ thread, reason: error.message }),
          Effect.andThen(send(target, Outbound.Notice.make(`eld couldn't answer that: ${error.message}`)))
        )
    }).pipe(
      Effect.catch((error) =>
        Effect.logError("couldn't send a reply").pipe(Effect.annotateLogs({ thread, reason: error.message }))
      )
    )

  const answerDirect = Effect.fn("Listener.answerDirect")(function*(
    thread: Thread.Name,
    batch: ReadonlyArray<DirectArrived>
  ) {
    const last = batch.at(-1)

    if (last === undefined) return

    const message: Thread.Message = {
      text: Thread.Text.make(batch.map((each) => each.message.text).join("\n")),
      images: batch.flatMap((each) => each.message.images)
    }

    const reply = yield* runDirectTurn(thread, last.target, message)

    yield* deliverReply(thread, last.target, reply)
  })

  const answerGroup = Effect.fn("Listener.answerGroup")(function*(batch: ReadonlyArray<GroupArrived>) {
    const last = batch.at(-1)

    if (last === undefined) return

    const message: Thread.Message = {
      text: Thread.Text.make(batch.map((each) => each.message.text).join("\n")),
      images: batch.flatMap((each) => each.message.images)
    }

    const commands: Thread.Commands = batch.every((each) => each.commands === "allowed") ? "allowed" : "denied"

    const context = Extension.Channel.make(
      `This is a group chat with ${
        last.members.join(", ")
      } through bluebubbles. Each message is prefixed with its speaker as [Name].`
    )

    const reply = yield* Effect.result(
      eld.turn({
        session: last.session,
        thread: last.thread,
        message,
        commands,
        context: Option.some(context),
        onEvent: Option.none()
      })
    )

    yield* deliverReply(last.thread, last.target, reply)
  })

  const workDirect = (thread: Thread.Name, mailbox: Queue.Queue<DirectArrived>) =>
    Queue.takeAll(mailbox).pipe(Effect.flatMap((batch) => answerDirect(thread, batch)), Effect.forever)

  const workGroup = (mailbox: Queue.Queue<GroupArrived>) =>
    Queue.takeAll(mailbox).pipe(Effect.flatMap(answerGroup), Effect.forever)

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

  const downloadImages = (said: Inbound.Said) =>
    Effect.forEach(Inbound.attachments(said), downloadOne, { concurrency: 4 }).pipe(
      Effect.map((items) => items.flatMap(Option.toArray))
    )

  const arrivedDirect = Effect.fn("Listener.arrivedDirect")(function*(decided: Direct) {
    const to = yield* Option.match(Inbound.original(decided.said), {
      onNone: () => Effect.succeedNone,
      onSome: lookUp
    })

    const downloaded = yield* downloadImages(decided.said)

    return {
      target: Outbound.Target.cases.Direct.make({ chat: decided.chat, to: decided.sender }),
      thread: decided.thread,
      message: Inbound.message(decided.said, to, downloaded)
    }
  })

  const deliverDirect = Effect.fn("Listener.deliverDirect")(function*(decided: Direct) {
    const next = yield* arrivedDirect(decided)

    if (yield* eld.steer(config.session, next.thread, next.message)) return

    const mailbox = directMailboxes.get(next.thread) ?? (yield* Queue.unbounded<DirectArrived>())

    directMailboxes.set(next.thread, mailbox)
    yield* Queue.offer(mailbox, next)
    yield* FiberMap.run(directWorkers, next.thread, workDirect(next.thread, mailbox), { onlyIfMissing: true })
  })

  const deliverGroup = Effect.fn("Listener.deliverGroup")(function*(
    session: Job.SessionName,
    decided: GroupAnswer,
    to: Option.Option<Wire.Message>
  ) {
    const downloaded = yield* downloadImages(decided.said)
    const message = Inbound.groupMessage(decided.said, decided.sender, to, downloaded, config.people, decided.commands)

    if (!decided.command && (yield* eld.steer(session, decided.thread, message))) return

    const mailbox = groupMailboxes.get(decided.thread) ?? (yield* Queue.unbounded<GroupArrived>())

    groupMailboxes.set(decided.thread, mailbox)
    yield* Queue.offer(mailbox, {
      session,
      target: Outbound.Target.cases.Group.make({ chat: decided.chat, recipients: decided.recipients }),
      thread: decided.thread,
      members: decided.members,
      message,
      commands: decided.commands
    })
    yield* FiberMap.run(groupWorkers, decided.thread, workGroup(mailbox), { onlyIfMissing: true })
  })

  const handleGroup = Effect.fn("Listener.handleGroup")(function*(candidate: GroupCandidate) {
    if (config.groupSession === undefined) return

    const groupSession = config.groupSession

    const fetched = yield* client.chat(candidate.chat).pipe(
      Effect.asSome,
      Effect.catch((error) =>
        Effect.logWarning("couldn't check a group chat's participants").pipe(
          Effect.annotateLogs({ reason: error.message }),
          Effect.as(Option.none<Wire.Chat>())
        )
      )
    )

    if (Option.isNone(fetched)) return

    const participants = Inbound.trustedParticipants(fetched.value, config)

    if (Option.isNone(participants)) {
      yield* Effect.logDebug("text ignored").pipe(Effect.annotateLogs({ why: Inbound.describe("groupNotTrusted") }))

      return
    }

    const to = yield* Option.match(Inbound.original(candidate.said), {
      onNone: () => Effect.succeedNone,
      onSome: lookUp
    })

    yield* Inbound.GroupDecision.match(Inbound.groupDecide(candidate, participants.value, to, config), {
      Ignore: ({ why }) => Effect.logDebug("text ignored").pipe(Effect.annotateLogs({ why: Inbound.describe(why) })),
      Hear: ({ thread, text }) =>
        Effect.logDebug("group text heard").pipe(
          Effect.annotateLogs({ thread }),
          Effect.andThen(
            eld.hear(groupSession, thread, text).pipe(
              Effect.catch((error) =>
                Effect.logWarning("couldn't record a group text").pipe(
                  Effect.annotateLogs({ thread, reason: error.message })
                )
              )
            )
          )
        ),
      Answer: (next) =>
        Effect.logInfo("group text received").pipe(
          Effect.annotateLogs({ thread: next.thread }),
          Effect.andThen(deliverGroup(groupSession, next, to))
        )
    })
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

      yield* Inbound.Decision.match(Inbound.decide(type, message, config), {
        Ignore: ({ why }) => Effect.logDebug("text ignored").pipe(Effect.annotateLogs({ why: Inbound.describe(why) })),
        Direct: (next) =>
          Effect.logInfo("text received").pipe(
            Effect.annotateLogs({ thread: next.thread }),
            Effect.andThen(deliverDirect(next))
          ),
        Group: handleGroup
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
