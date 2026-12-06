import { DateTime, Effect, Option, Record, Redacted, Schedule, Schema } from "effect"
import { HttpClient, type HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http"
import { Auth, Endpoints } from "./Auth.ts"
import * as Calendar from "./Calendar/Calendar.ts"
import * as Mail from "./Mail/Mail.ts"
import * as Wire from "./Wire.ts"

const calls = {
  search: "search Gmail",
  get: "read a message from Gmail",
  thread: "read a thread from Gmail",
  attachment: "read an attachment from Gmail",
  send: "send mail through Gmail",
  labels: "list Gmail's labels",
  label: "change a message's labels",
  profile: "read the Gmail profile",
  history: "read Gmail's history",
  calendars: "list calendars",
  events: "list calendar events",
  event: "read a calendar event",
  create: "create a calendar event",
  update: "change a calendar event",
  remove: "delete a calendar event",
  sync: "read calendar changes"
}

const Call = Schema.Literals(Record.keys(calls))

const Status = Schema.Int.pipe(Schema.brand("HttpStatus"))

class ClientError extends Schema.TaggedError<ClientError>()("GoogleError", {
  call: Call,
  status: Schema.optional(Status),
  cause: Schema.Defect()
}) {
  override get message(): string {
    return `couldn't ${calls[this.call]}${this.status === undefined ? "" : ` (HTTP ${this.status})`}`
  }
}

class Gone extends Schema.TaggedError<Gone>()("GoogleGone", { call: Call }) {
  override get message(): string {
    return `couldn't ${calls[this.call]}: Google no longer has that starting point`
  }
}

const failed = (call: typeof Call.Type) => (cause: unknown) =>
  new ClientError({
    call,
    status: Schema.is(Schema.Struct({ response: Schema.Struct({ status: Status }) }))(cause)
      ? cause.response.status
      : undefined,
    cause
  })

const SendBody = Schema.Struct({ raw: Wire.Raw, threadId: Schema.optional(Wire.ThreadId) })

const LabelBody = Schema.Struct({ addLabelIds: Schema.Array(Wire.LabelId), removeLabelIds: Schema.Array(Wire.LabelId) })

export const Max = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })).pipe(Schema.brand("ResultLimit"))

export type Max = typeof Max.Type

export const max = (value: number) => Max.make(value)

export const Updates = Schema.Literals(["all", "externalOnly", "none"])

export type Updates = typeof Updates.Type

const paged = (request: HttpClientRequest.HttpClientRequest, token: Option.Option<Wire.PageToken>) =>
  Option.match(token, {
    onNone: () => request,
    onSome: (each) => HttpClientRequest.setUrlParam(request, "pageToken", each)
  })

export const make = Effect.gen(function*() {
  const auth = yield* Auth
  const endpoints = yield* Endpoints

  const signed = (yield* HttpClient.HttpClient).pipe(
    HttpClient.mapRequestEffect((request) =>
      Effect.map(auth.token, (token) => HttpClientRequest.bearerToken(request, Redacted.value(token)))
    ),
    HttpClient.mapRequest(HttpClientRequest.acceptJson),
    HttpClient.filterStatusOk
  )

  const reading = signed.pipe(
    HttpClient.timeout("30 seconds"),
    HttpClient.retryTransient({ schedule: Schedule.exponential("200 millis"), times: 3 })
  )

  const writing = signed.pipe(HttpClient.timeout("60 seconds"))

  const gmail = (path: string) => `${endpoints.gmail}${path}`

  const gone = (call: typeof Call.Type, status: number) => ({
    HttpClientError: (error: HttpClientError.HttpClientError) =>
      Effect.fail(error.response?.status === status ? new Gone({ call }) : failed(call)(error)),
    SchemaError: (error: Schema.SchemaError) => Effect.fail(failed(call)(error))
  })

  const calendar = (id: Wire.CalendarId, path = "") =>
    `${endpoints.calendar}/calendars/${encodeURIComponent(id)}/events${path}`

  const message = Effect.fn("Client.message")(function*(id: Wire.MessageId, format: "full" | "metadata") {
    return yield* reading.get(gmail(`/messages/${encodeURIComponent(id)}`), {
      urlParams: { format, metadataHeaders: ["From", "To", "Cc", "Subject", "Date", "Message-ID", "References"] }
    }).pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.Message)), Effect.mapError(failed("get")))
  })

  const search = Effect.fn("Client.search")(function*(query: string, limit: Max) {
    const list = yield* reading.get(gmail("/messages"), { urlParams: { q: query, maxResults: limit } }).pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.MessageList)),
      Effect.mapError(failed("search"))
    )

    return yield* Effect.forEach(list.messages ?? [], (each) => message(each.id, "metadata"), { concurrency: 5 })
  })

  const thread = Effect.fn("Client.thread")(function*(id: Wire.ThreadId) {
    return yield* reading.get(gmail(`/threads/${encodeURIComponent(id)}`), { urlParams: { format: "full" } }).pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.Thread)),
      Effect.map((each) => each.messages ?? []),
      Effect.mapError(failed("thread"))
    )
  })

  const attachment = Effect.fn("Client.attachment")(function*(id: Wire.MessageId, attachmentId: Wire.AttachmentId) {
    return yield* reading.get(
      gmail(`/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}`)
    ).pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.PartBody)), Effect.mapError(failed("attachment")))
  })

  const send = Effect.fn("Client.send")(function*(draft: Mail.Draft, threadId: Option.Option<Wire.ThreadId>) {
    return yield* HttpClientRequest.post(gmail("/messages/send")).pipe(
      HttpClientRequest.schemaBodyJson(SendBody)({
        raw: Wire.Raw.make(Mail.compose(draft)),
        threadId: Option.getOrUndefined(threadId)
      }),
      Effect.flatMap(writing.execute),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.Sent)),
      Effect.mapError(failed("send"))
    )
  })

  const labels = reading.get(gmail("/labels")).pipe(
    Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.Labels)),
    Effect.map((each) => each.labels ?? []),
    Effect.mapError(failed("labels"))
  )

  const label = Effect.fn("Client.label")(function*(
    id: Wire.MessageId,
    add: ReadonlyArray<Wire.LabelId>,
    remove: ReadonlyArray<Wire.LabelId>
  ) {
    return yield* HttpClientRequest.post(gmail(`/messages/${encodeURIComponent(id)}/modify`)).pipe(
      HttpClientRequest.schemaBodyJson(LabelBody)({ addLabelIds: add, removeLabelIds: remove }),
      Effect.flatMap(writing.execute),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.Message)),
      Effect.mapError(failed("label"))
    )
  })

  const profile = reading.get(gmail("/profile")).pipe(
    Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.Profile)),
    Effect.mapError(failed("profile"))
  )

  const history = Effect.fn("Client.history")(function*(start: Wire.HistoryId) {
    const records: Array<Wire.HistoryRecord> = []
    let token = Option.none<Wire.PageToken>()
    let latest = start

    do {
      const request = HttpClientRequest.get(gmail("/history")).pipe(
        HttpClientRequest.setUrlParams({ startHistoryId: start, historyTypes: "messageAdded" })
      )

      const answer = yield* reading.execute(paged(request, token)).pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.History)),
        Effect.catchTags(gone("history", 404))
      )

      records.push(...(answer.history ?? []))
      latest = answer.historyId
      token = Option.fromNullishOr(answer.nextPageToken)
    } while (Option.isSome(token))

    return { records, latest }
  })

  const calendars = Effect.fn("Client.calendars")(function*() {
    const all: Array<Wire.CalendarEntry> = []
    let token = Option.none<Wire.PageToken>()

    do {
      const answer = yield* reading.execute(
        paged(HttpClientRequest.get(`${endpoints.calendar}/users/me/calendarList`), token)
      ).pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.CalendarList)),
        Effect.mapError(failed("calendars"))
      )

      all.push(...(answer.items ?? []))
      token = Option.fromNullishOr(answer.nextPageToken)
    } while (Option.isSome(token))

    return all
  })

  const events = Effect.fn("Client.events")(function*(id: Wire.CalendarId, from: Calendar.Moment, to: Calendar.Moment) {
    const all: Array<Wire.Event> = []
    let token = Option.none<Wire.PageToken>()

    do {
      const request = HttpClientRequest.get(calendar(id)).pipe(
        HttpClientRequest.setUrlParams({
          timeMin: from,
          timeMax: to,
          singleEvents: "true",
          orderBy: "startTime",
          maxResults: "250"
        })
      )

      const answer = yield* reading.execute(paged(request, token)).pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.Events)),
        Effect.mapError(failed("events"))
      )

      all.push(...(answer.items ?? []))
      token = Option.fromNullishOr(answer.nextPageToken)
    } while (Option.isSome(token))

    return all
  })

  const event = Effect.fn("Client.event")(function*(id: Wire.CalendarId, eventId: Wire.EventId) {
    return yield* reading.get(calendar(id, `/${encodeURIComponent(eventId)}`)).pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.Event)),
      Effect.mapError(failed("event"))
    )
  })

  const create = Effect.fn("Client.create")(
    function*(id: Wire.CalendarId, changes: Calendar.Changes, updates: Updates) {
      const body = yield* Schema.encodeEffect(Wire.EventPatch)(Calendar.body(changes)).pipe(Effect.orDie)

      return yield* HttpClientRequest.post(calendar(id)).pipe(
        HttpClientRequest.setUrlParam("sendUpdates", updates),
        HttpClientRequest.bodyJson(body),
        Effect.flatMap(writing.execute),
        Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.Event)),
        Effect.mapError(failed("create"))
      )
    }
  )

  const update = Effect.fn("Client.update")(function*(
    id: Wire.CalendarId,
    eventId: Wire.EventId,
    patch: Wire.EventPatch,
    updates: Updates
  ) {
    const body = yield* Schema.encodeEffect(Wire.EventPatch)(patch).pipe(Effect.orDie)

    return yield* HttpClientRequest.patch(calendar(id, `/${encodeURIComponent(eventId)}`)).pipe(
      HttpClientRequest.setUrlParam("sendUpdates", updates),
      HttpClientRequest.bodyJson(body),
      Effect.flatMap(writing.execute),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.Event)),
      Effect.mapError(failed("update"))
    )
  })

  const remove = Effect.fn("Client.remove")(function*(id: Wire.CalendarId, eventId: Wire.EventId, updates: Updates) {
    yield* writing.execute(
      HttpClientRequest.delete(calendar(id, `/${encodeURIComponent(eventId)}`)).pipe(
        HttpClientRequest.setUrlParam("sendUpdates", updates)
      )
    ).pipe(Effect.asVoid, Effect.mapError(failed("remove")))
  })

  const sync = Effect.fn("Client.sync")(function*(id: Wire.CalendarId, since: Option.Option<Wire.SyncToken>) {
    const all: Array<Wire.Event> = []
    let token = Option.none<Wire.PageToken>()
    let next = Option.none<Wire.SyncToken>()

    const from = Option.isSome(since)
      ? HttpClientRequest.setUrlParam("syncToken", since.value)
      : HttpClientRequest.setUrlParam("timeMin", DateTime.formatIso(yield* DateTime.now))

    do {
      const request = HttpClientRequest.get(calendar(id)).pipe(HttpClientRequest.setUrlParam("maxResults", "250"), from)

      const answer = yield* reading.execute(paged(request, token)).pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(Wire.Events)),
        Effect.catchTags(gone("sync", 410))
      )

      all.push(...(answer.items ?? []))
      token = Option.fromNullishOr(answer.nextPageToken)
      next = Option.orElse(Option.fromNullishOr(answer.nextSyncToken), () => next)
    } while (Option.isSome(token))

    return { events: all, next }
  })

  return {
    message,
    search,
    thread,
    attachment,
    send,
    labels,
    label,
    profile,
    history,
    calendars,
    events,
    event,
    create,
    update,
    remove,
    sync
  }
})

export type Client = Effect.Success<typeof make>
