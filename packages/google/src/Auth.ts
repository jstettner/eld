import { Clock, Context, Effect, type FileSystem, Layer, Option, Record, Redacted, Ref, Schedule, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { Time } from "eld"
import type { Home } from "eld/Home"
import * as Secrets from "eld/Secrets/Secrets"
import * as SecretsFile from "eld/Secrets/SecretsFile"
import * as Wire from "./Wire.ts"

export const Url = Schema.String.check(Schema.isPattern(/^https?:\/\/\S+$/)).pipe(Schema.brand("GoogleUrl"))

export type Url = typeof Url.Type

export class Endpoints extends Context.Service<Endpoints, {
  readonly oauth: Url
  readonly gmail: Url
  readonly calendar: Url
}>()("google/Endpoints") {
  static readonly layer = Layer.succeed(Endpoints, {
    oauth: Url.make("https://oauth2.googleapis.com/token"),
    gmail: Url.make("https://gmail.googleapis.com/gmail/v1/users/me"),
    calendar: Url.make("https://www.googleapis.com/calendar/v3")
  })
}

const secrets = {
  clientId: Secrets.Name.make("google-client-id"),
  clientSecret: Secrets.Name.make("google-client-secret"),
  refreshToken: Secrets.Name.make("google-refresh-token")
}

class MissingSecret extends Schema.TaggedError<MissingSecret>()("MissingSecret", { secret: Secrets.Name }) {
  override get message(): string {
    return `eld has no secret named ${this.secret}; the person sets it with \`eld secret set ${this.secret}\``
  }
}

const Status = Schema.Int.pipe(Schema.brand("HttpStatus"))

class Refused extends Schema.TaggedError<Refused>()("Refused", { status: Status }) {
  override get message(): string {
    return `Google refused the refresh token (HTTP ${this.status}); it may have been revoked, and the person needs to authorize bot@example.com again`
  }
}

class Unreachable extends Schema.TaggedError<Unreachable>()("Unreachable", { cause: Schema.Defect() }) {
  override get message(): string {
    return "Google's token endpoint couldn't be reached"
  }
}

export class AuthError extends Schema.TaggedError<AuthError>()("GoogleAuthError", {
  reason: Schema.Union([MissingSecret, Refused, Unreachable])
}) {
  override get message(): string {
    return `couldn't sign in to Google: ${this.reason.message}`
  }
}

interface Held {
  readonly token: Redacted.Redacted<string>
  readonly until: Time.EpochMillis
}

const MARGIN = 60_000

export const fresh = (held: Option.Option<Held>, now: Time.EpochMillis): Option.Option<Redacted.Redacted<string>> =>
  Option.map(Option.filter(held, ({ until }) => until - MARGIN > now), ({ token }) => token)

export class Auth extends Context.Service<Auth, {
  readonly token: Effect.Effect<Redacted.Redacted<string>, AuthError>
}>()("google/Auth") {
  static readonly layer = Layer.effect(
    Auth,
    Effect.gen(function*() {
      const http = (yield* HttpClient.HttpClient).pipe(
        HttpClient.timeout("20 seconds"),
        HttpClient.retryTransient({ schedule: Schedule.exponential("200 millis"), times: 3 })
      )

      const endpoints = yield* Endpoints
      const files = yield* Effect.context<FileSystem.FileSystem | Home>()
      const held = yield* Ref.make(Option.none<Held>())

      const secret = (all: Secrets.Secrets, name: Secrets.Name) =>
        Option.match(Record.get(all, name), {
          onNone: () => Effect.fail(new AuthError({ reason: new MissingSecret({ secret: name }) })),
          onSome: (value) => Effect.succeed(Redacted.value(value))
        })

      const refresh = Effect.gen(function*() {
        const all = yield* SecretsFile.read().pipe(
          Effect.provide(files),
          Effect.mapError((cause) => new AuthError({ reason: new Unreachable({ cause }) }))
        )

        const form = {
          client_id: yield* secret(all, secrets.clientId),
          client_secret: yield* secret(all, secrets.clientSecret),
          refresh_token: yield* secret(all, secrets.refreshToken),
          grant_type: "refresh_token"
        }

        const response = yield* http.execute(
          HttpClientRequest.post(endpoints.oauth).pipe(
            HttpClientRequest.bodyUrlParams(form)
          )
        ).pipe(Effect.mapError((cause) => new AuthError({ reason: new Unreachable({ cause }) })))

        if (response.status >= 400) {
          return yield* new AuthError({ reason: new Refused({ status: Status.make(response.status) }) })
        }

        const answer = yield* HttpClientResponse.schemaBodyJson(Wire.Token)(response).pipe(
          Effect.mapError((cause) => new AuthError({ reason: new Unreachable({ cause }) }))
        )

        const now = yield* Clock.currentTimeMillis
        const token = Redacted.make(answer.access_token)

        yield* Ref.set(held, Option.some({ token, until: Time.EpochMillis.make(now + answer.expires_in * 1000) }))

        return token
      })

      const token = Effect.gen(function*() {
        const now = Time.EpochMillis.make(yield* Clock.currentTimeMillis)

        return yield* Option.match(fresh(yield* Ref.get(held), now), {
          onNone: () => refresh,
          onSome: Effect.succeed
        })
      })

      return Auth.of({ token })
    })
  )
}
