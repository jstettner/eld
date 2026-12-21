import { Array, Option, Record, Redacted, Result, Schema } from "effect"

export const Name = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]*$/)).pipe(Schema.brand("SecretName"))

export type Name = typeof Name.Type

export const Secrets = Schema.Record(Name, Schema.RedactedFromValue(Schema.NonEmptyString)).annotate({
  identifier: "Secrets"
})

export type Secrets = typeof Secrets.Type

export const empty: Secrets = {}

const Reference = Schema.Struct({ secret: Name }).annotate({ identifier: "SecretReference" })

const decodeReference = Schema.decodeUnknownOption(Reference, { onExcessProperty: "error" })

const decodeObject = Schema.decodeUnknownOption(Schema.JsonObject)

const decodeArray = Schema.decodeUnknownOption(Schema.Array(Schema.Json))

export const referenceIn = (value: Schema.Json): Option.Option<Name> =>
  Option.map(decodeReference(value), ({ secret }) => secret)

const missingIn = (value: Schema.Json, secrets: Secrets): ReadonlyArray<Name> =>
  Option.match(referenceIn(value), {
    onSome: (name) => (secrets[name] === undefined ? [name] : []),
    onNone: () =>
      Option.match(decodeArray(value), {
        onSome: (items) => items.flatMap((each) => missingIn(each, secrets)),
        onNone: () =>
          Option.match(decodeObject(value), {
            onSome: (entries) => Record.values(entries).flatMap((each) => missingIn(each, secrets)),
            onNone: () => []
          })
      })
  })

const filled = (value: Schema.Json, secrets: Secrets): Schema.Json =>
  Option.match(referenceIn(value), {
    onSome: (name) => {
      const secret = secrets[name]

      return secret === undefined ? value : Redacted.value(secret)
    },
    onNone: () =>
      Option.match(decodeArray(value), {
        onSome: (items) => items.map((each) => filled(each, secrets)),
        onNone: () =>
          Option.match(decodeObject(value), {
            onSome: (entries) => Record.map(entries, (each) => filled(each, secrets)),
            onNone: () => value
          })
      })
  })

const ParseMessage = Schema.String.pipe(Schema.brand("SecretJsonParseMessage"))

export const ResolveFailure = Schema.TaggedUnion({
  InvalidJson: { message: ParseMessage },
  MissingSecrets: { names: Schema.Array(Name) }
}).annotate({ identifier: "SecretResolveFailure" })

const decodeJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Json))

export const resolve = (value: Schema.Json, secrets: Secrets): Result.Result<Schema.Json, ReadonlyArray<Name>> => {
  const missing = Array.dedupe(missingIn(value, secrets))

  return missing.length > 0 ? Result.fail(missing) : Result.succeed(filled(value, secrets))
}

export const resolveJson = (
  text: string,
  secrets: Secrets
): Result.Result<Schema.Json, typeof ResolveFailure.Type> =>
  Result.flatMap(
    Result.mapError(decodeJson(text), (error) =>
      ResolveFailure.cases.InvalidJson.make({ message: ParseMessage.make(error.message) })),
    (json) =>
      Result.mapError(resolve(json, secrets), (names) => ResolveFailure.cases.MissingSecrets.make({ names }))
  )
