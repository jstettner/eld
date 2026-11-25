import { preferHttpClientRetryRule } from "../rules/prefer-http-client-retry.ts"
import { tester } from "./RuleTester.ts"

const source = "/repo/packages/hosting/src/Callers/Ornn/OrnnClient.ts"

const handWritten = `import { Cause, Config, Duration, Effect, Predicate, Schedule, type Schema } from "effect"
import { type HttpBody, HttpClient, HttpClientError, HttpClientRequest } from "effect/http"

export const KEY = "ORNN_API_KEY"

const API = "https://api.ornn.com"

const ORNN_CALL = Duration.seconds(10)

const ORNN_RETRY = Schedule.exponential("200 millis")

const ORNN_RETRIES = 2

export const make = Effect.gen(function*() {
  return (yield* HttpClient.HttpClient).pipe(
    HttpClient.mapRequest(HttpClientRequest.prependUrl(API)),
    HttpClient.mapRequest(HttpClientRequest.bearerToken(yield* Config.Redacted(KEY))),
    HttpClient.mapRequest(HttpClientRequest.acceptJson),
    HttpClient.filterStatusOk
  )
})

export type Failure =
  | HttpClientError.HttpClientError
  | Cause.TimeoutError
  | Schema.SchemaError
  | HttpBody.HttpBodyError

export const retryable = (error: Failure): boolean => {
  if (Cause.isTimeoutError(error)) return true

  if (!HttpClientError.isHttpClientError(error)) return false

  const { reason } = error

  if (Predicate.isTagged(reason, "TransportError")) return true

  if (!Predicate.isTagged(reason, "StatusCodeError")) return false

  const { status } = reason.response

  return status === 408 || status === 429 || status >= 500
}

export const within = <A, E extends Failure, R>(call: Effect.Effect<A, E, R>) =>
  call.pipe(
    Effect.timeout(ORNN_CALL),
    Effect.retry({ schedule: ORNN_RETRY, times: ORNN_RETRIES, while: retryable })
  )
`

const onTheClient = `import { Config, Effect, Schedule } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"

export const KEY = "ORNN_API_KEY"

const API = "https://api.ornn.com"

export const make = Effect.gen(function*() {
  return (yield* HttpClient.HttpClient).pipe(
    HttpClient.mapRequest(HttpClientRequest.prependUrl(API)),
    HttpClient.mapRequest(HttpClientRequest.bearerToken(yield* Config.Redacted(KEY))),
    HttpClient.mapRequest(HttpClientRequest.acceptJson),
    HttpClient.filterStatusOk,
    HttpClient.timeout("10 seconds"),
    HttpClient.retryTransient({ times: 2, schedule: Schedule.exponential("200 millis") })
  )
})
`

const classifying = `import { Effect } from "effect"
import { HttpClient } from "effect/http"

export const sourceError = Effect.mapError((cause) =>
  new SourceError({ reason: HttpClient.isTransientError(cause) ? "Unavailable" : "Refused", cause })
)

export const polled = check.pipe(Effect.retry({ times: 3 }))
`

tester.run("prefer-http-client-retry", preferHttpClientRetryRule, {
  valid: [
    { filename: source, code: onTheClient },
    { filename: "/repo/packages/hosting/src/Callers/Ornn/OrnnListings.ts", code: classifying },
    {
      filename: "/repo/packages/core/src/Billing/Meter.ts",
      code:
        "import { Effect } from \"effect\"\nexport const charged = charge.pipe(Effect.timeout(\"5 seconds\"), Effect.retry({ times: 3 }))"
    },
    {
      filename: "/repo/packages/core/src/Api/Errors.ts",
      code: "export const notFound = (response) => response.status === 404 || response.status >= 400"
    },
    {
      filename: "/repo/packages/core/src/Run/Run.ts",
      code: "export const ended = (run) => run.status === \"failed\" || isTagged(run, \"Cancelled\")"
    },
    { filename: "/repo/packages/hosting/test/Callers/Ornn/OrnnClient.test.ts", code: handWritten }
  ],
  invalid: [
    ...[source, "/repo/packages/inference/src/Bedrock/Catalog.ts"].map((filename) => ({
      filename,
      code: handWritten,
      errors: [
        { messageId: "reasonTag" },
        { messageId: "reasonTag" },
        { messageId: "effectRetry" },
        { messageId: "effectRetry" }
      ]
    })),
    {
      filename: source,
      code:
        "export const busy = (error) => error.reason._tag === \"StatusCodeError\" && 499 < error.reason.response.status",
      errors: [{ messageId: "reasonTag" }, { messageId: "status" }]
    },
    {
      filename: source,
      code:
        "export const busy = (response) => response.status === 408 || response.status == 429 || response.status >= 500",
      errors: [{ messageId: "status" }, { messageId: "status" }, { messageId: "status" }]
    },
    {
      filename: source,
      code:
        "export const why = (reason) => {\n  switch (reason._tag) {\n    case \"TransportError\":\n      return true\n  }\n}",
      errors: [{ messageId: "reasonTag" }]
    },
    {
      filename: source,
      code:
        "import * as HttpClient from \"effect/http/HttpClient\"\nimport { Effect } from \"effect\"\nexport const call = (client: HttpClient.HttpClient) => client.get(\"/\").pipe(Effect.retry({ times: 2 }))",
      errors: [{ messageId: "effectRetry" }]
    }
  ]
})
