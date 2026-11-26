import { Option, Predicate, Redacted, Result, Schema } from "effect"

export const Name = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]*$/)).pipe(Schema.brand("SecretName"))

export type Name = typeof Name.Type

export const Secrets = Schema.Record(Name, Schema.RedactedFromValue(Schema.NonEmptyString)).annotate({
  identifier: "Secrets"
})

export type Secrets = typeof Secrets.Type

export const empty: Secrets = {}

const decodeName = Schema.decodeUnknownOption(Name)

const isFields = (value: Schema.Json): value is Schema.JsonObject => Predicate.isObject(value) && !Array.isArray(value)

const isList = (value: Schema.Json): value is Schema.JsonArray => Array.isArray(value)

export const referenceIn = (value: Schema.Json): Option.Option<Name> => {
  if (!isFields(value) || Object.keys(value).length !== 1) return Option.none()

  return Option.flatMap(Option.fromNullishOr(value["secret"]), decodeName)
}

const missingIn = (value: Schema.Json, secrets: Secrets): ReadonlyArray<Name> =>
  Option.match(referenceIn(value), {
    onSome: (name) => (secrets[name] === undefined ? [name] : []),
    onNone: () =>
      isList(value)
        ? value.flatMap((each) => missingIn(each, secrets))
        : isFields(value)
        ? Object.values(value).flatMap((each) => missingIn(each, secrets))
        : []
  })

const filled = (value: Schema.Json, secrets: Secrets): Schema.Json =>
  Option.match(referenceIn(value), {
    onSome: (name) => {
      const secret = secrets[name]

      return secret === undefined ? value : Redacted.value(secret)
    },
    onNone: () =>
      isList(value)
        ? value.map((each) => filled(each, secrets))
        : isFields(value)
        ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, filled(each, secrets)]))
        : value
  })

export const resolve = (value: Schema.Json, secrets: Secrets): Result.Result<Schema.Json, ReadonlyArray<Name>> => {
  const missing = Array.from(new Set(missingIn(value, secrets)))

  return missing.length > 0 ? Result.fail(missing) : Result.succeed(filled(value, secrets))
}
