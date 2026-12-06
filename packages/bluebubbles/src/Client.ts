import { Effect, flow, Option, Record, Redacted, Schedule, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { Time } from "eld"
import { randomUUID } from "node:crypto"
import type * as Config from "./Config.ts"
import * as Outbound from "./Outbound.ts"
import * as Wire from "./Wire.ts"

const calls = {
  ping: "reach BlueBubbles Server",
  webhooks: "list BlueBubbles' webhooks",
  register: "register eld's webhook with BlueBubbles",
  remove: "remove an old webhook from BlueBubbles",
  send: "send a message through BlueBubbles",
  since: "ask BlueBubbles for messages eld missed",
  find: "ask BlueBubbles for the message a text points to",
  chat: "ask BlueBubbles for a chat's participants",
  attachment: "download an attachment from BlueBubbles"
}

export class ClientError extends Schema.TaggedError<ClientError>()("BlueBubblesError", {
  call: Schema.Literals(Record.keys(calls)),
  cause: Schema.Defect()
}) {
  override get message(): string {
    return `couldn't ${calls[this.call]}`
  }
}

const NewWebhook = Schema.Struct({ url: Wire.WebhookUrl, events: Schema.Array(Schema.Literal("new-message")) })

const Limit = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 })).pipe(Schema.brand("QueryLimit"))

const Query = Schema.Struct({
  after: Time.EpochMillis,
  sort: Schema.Literal("ASC"),
  limit: Limit,
  with: Schema.Array(Schema.Literals(["chat", "attachment"]))
})

const TempGuid = Schema.String.pipe(Schema.brand("TempGuid"))

const SendText = Schema.Struct({
  chatGuid: Wire.ChatGuid,
  tempGuid: TempGuid,
  message: Outbound.Part,
  method: Schema.Literal("apple-script")
})

const failed = (call: ClientError["call"]) => (cause: unknown) => new ClientError({ call, cause })

export const make = Effect.fn("Client.make")(function*(config: Config.Config) {
  const base = (yield* HttpClient.HttpClient).pipe(
    HttpClient.mapRequest(flow(
      HttpClientRequest.prependUrl(config.server),
      HttpClientRequest.setUrlParam("password", Redacted.value(config.password))
    )),
    HttpClient.filterStatusOk
  )

  const json = base.pipe(HttpClient.mapRequest(HttpClientRequest.acceptJson))

  const idempotent = json.pipe(
    HttpClient.timeout("15 seconds"),
    HttpClient.retryTransient({ schedule: Schedule.exponential("200 millis"), times: 3 })
  )

  const downloads = base.pipe(
    HttpClient.timeout("10 seconds"),
    HttpClient.retryTransient({ schedule: Schedule.exponential("300 millis"), times: 3 })
  )

  const sending = json.pipe(HttpClient.timeout("90 seconds"))

  const ping = idempotent.get("/api/v1/ping").pipe(Effect.asVoid, Effect.mapError(failed("ping")))

  const webhooks = idempotent.get("/api/v1/webhook").pipe(
    Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.Webhooks)),
    Effect.map((answer) => answer.data),
    Effect.mapError(failed("webhooks"))
  )

  const register = Effect.fn("Client.register")(function*(url: Wire.WebhookUrl) {
    return yield* HttpClientRequest.post("/api/v1/webhook").pipe(
      HttpClientRequest.schemaBodyJson(NewWebhook)({ url, events: ["new-message"] }),
      Effect.flatMap(idempotent.execute),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.Created)),
      Effect.map((answer) => answer.data),
      Effect.mapError(failed("register"))
    )
  })

  const remove = Effect.fn("Client.remove")(function*(webhook: Wire.Webhook) {
    yield* idempotent.del(`/api/v1/webhook/${webhook.id}`).pipe(Effect.asVoid, Effect.mapError(failed("remove")))
  })

  const send = Effect.fn("Client.send")(
    function*(chat: Wire.ChatGuid, text: Outbound.Message) {
      yield* Effect.forEach(Outbound.parts(text), (part) =>
        HttpClientRequest.post("/api/v1/message/text").pipe(
          HttpClientRequest.schemaBodyJson(SendText)({
            chatGuid: chat,
            tempGuid: TempGuid.make(randomUUID()),
            message: part,
            method: "apple-script"
          }),
          Effect.flatMap(sending.execute),
          Effect.asVoid,
          Effect.mapError(failed("send"))
        ), { discard: true })
    }
  )

  const since = Effect.fn("Client.since")(function*(after: Time.EpochMillis) {
    return yield* HttpClientRequest.post("/api/v1/message/query").pipe(
      HttpClientRequest.schemaBodyJson(Query)({
        after,
        sort: "ASC",
        limit: Limit.make(500),
        with: ["chat", "attachment"]
      }),
      Effect.flatMap(idempotent.execute),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.Found)),
      Effect.map((answer) => answer.data),
      Effect.mapError(failed("since"))
    )
  })

  const find = Effect.fn("Client.find")(function*(guid: Wire.MessageGuid) {
    return yield* HttpClientRequest.get(`/api/v1/message/${encodeURIComponent(guid)}`).pipe(
      HttpClientRequest.setUrlParam("with", "attachment"),
      idempotent.execute,
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.Fetched)),
      Effect.map((answer) => answer.data),
      Effect.mapError(failed("find"))
    )
  })

  const chat = Effect.fn("Client.chat")(function*(guid: Wire.ChatGuid) {
    return yield* HttpClientRequest.get(`/api/v1/chat/${encodeURIComponent(guid)}`).pipe(
      HttpClientRequest.setUrlParam("with", "participants"),
      idempotent.execute,
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.FetchedChat)),
      Effect.map((answer) => answer.data),
      Effect.mapError(failed("chat"))
    )
  })

  const attachment = Effect.fn("Client.attachment")(function*(guid: Wire.AttachmentGuid) {
    return yield* downloads.get(`/api/v1/attachment/${encodeURIComponent(guid)}/download`).pipe(
      Effect.flatMap((response) =>
        response.arrayBuffer.pipe(
          Effect.map((buffer) => ({
            bytes: new Uint8Array(buffer),
            contentType: Option.map(Option.fromNullishOr(response.headers["content-type"]), Wire.MimeType.make)
          }))
        )
      ),
      Effect.mapError(failed("attachment"))
    )
  })

  return { ping, webhooks, register, remove, send, since, find, chat, attachment }
})
