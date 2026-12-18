import { Option, Predicate, Record, Redacted, Schema } from "effect"
import * as Secrets from "./Secrets/Secrets.ts"

const HIDDEN = String(Redacted.make(""))

const LABELLED = String(Redacted.make("", { label: "label" })).replace("label>", "")

const isHidden = <A>(value: A): boolean =>
  Redacted.isRedacted(value)
  || (Predicate.isString(value) && (value === HIDDEN || (value.startsWith(LABELLED) && value.endsWith(">"))))

const decodeObject = Schema.decodeUnknownOption(Schema.JsonObject)

const decodeArray = Schema.decodeUnknownOption(Schema.Array(Schema.Json))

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
