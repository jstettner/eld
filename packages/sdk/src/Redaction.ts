import { Option, Predicate, Record, Redacted, Result, Schema } from "effect"
import * as Secrets from "./Secrets/Secrets.ts"

const HIDDEN = String(Redacted.make(""))

const LABELLED = String(Redacted.make("", { label: "label" })).replace("label>", "")

const isHidden = <A>(value: A): boolean =>
  Redacted.isRedacted(value)
  || (Predicate.isString(value) && (value === HIDDEN || (value.startsWith(LABELLED) && value.endsWith(">"))))

const decodeObject = Schema.decodeUnknownOption(Schema.JsonObject)

const decodeArray = Schema.decodeUnknownOption(Schema.Array(Schema.Json))

const decodeJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Json))

const encodePrettyJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json, { space: 2 }))

export const redact = <A>(raw: Schema.Json, decoded: A): Schema.Json => {
  if (Option.isSome(Secrets.referenceIn(raw))) return raw

  if (isHidden(decoded)) return HIDDEN

  const rawItems = decodeArray(raw)

  if (Option.isSome(rawItems) && Array.isArray(decoded)) {
    return rawItems.value.map((each, index) => {
      const inner = decoded[index]

      return inner === undefined ? each : redact(each, inner)
    })
  }

  const rawEntries = decodeObject(raw)

  if (Option.isSome(rawEntries) && Predicate.isObject(decoded)) {
    return Record.map(rawEntries.value, (value, key) => {
      const inner = decoded[key]

      return inner === undefined ? value : redact(value, inner)
    })
  }

  return raw
}

export const redactJson = <A>(written: string, decoded: A): Result.Result<string, Schema.SchemaError> =>
  Result.map(decodeJson(written), (raw) => encodePrettyJson(redact(raw, decoded)))

export const redactJsonWith = <A>(
  written: string,
  decode: (raw: Schema.Json) => Result.Result<A, Schema.SchemaError>
): Result.Result<string, Schema.SchemaError> =>
  Result.flatMap(
    decodeJson(written),
    (raw) => Result.map(decode(raw), (decoded) => encodePrettyJson(redact(raw, decoded)))
  )
