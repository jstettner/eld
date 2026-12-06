import { Option, Predicate, Record, Redacted, Schema } from "effect"
import * as Secrets from "./Secrets/Secrets.ts"

const HIDDEN = String(Redacted.make(""))

const LABELLED = String(Redacted.make("", { label: "label" })).replace("label>", "")

const isHidden = (value: Schema.Json): boolean =>
  Predicate.isString(value) && (value === HIDDEN || (value.startsWith(LABELLED) && value.endsWith(">")))

const decodeObject = Schema.decodeUnknownOption(Schema.JsonObject)

const decodeArray = Schema.decodeUnknownOption(Schema.Array(Schema.Json))

export const redact = (raw: Schema.Json, decoded: Schema.Json): Schema.Json => {
  if (Option.isSome(Secrets.referenceIn(raw))) return raw

  if (isHidden(decoded)) return HIDDEN

  const arrays = Option.all([decodeArray(raw), decodeArray(decoded)])

  if (Option.isSome(arrays)) {
    const [rawItems, decodedItems] = arrays.value

    return rawItems.map((each, index) => {
      const inner = decodedItems[index]

      return inner === undefined ? each : redact(each, inner)
    })
  }

  const objects = Option.all([decodeObject(raw), decodeObject(decoded)])

  if (Option.isSome(objects)) {
    const [rawEntries, decodedEntries] = objects.value

    return Record.map(rawEntries, (value, key) => {
      const inner = decodedEntries[key]

      return inner === undefined ? value : redact(value, inner)
    })
  }

  return raw
}
