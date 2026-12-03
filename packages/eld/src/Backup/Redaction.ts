import { Option, Predicate, Redacted, type Schema } from "effect"
import * as Secrets from "../Secrets/Secrets.ts"

const HIDDEN = String(Redacted.make(""))

const LABELLED = String(Redacted.make("", { label: "label" })).replace("label>", "")

const isHidden = (value: Schema.Json): boolean =>
  Predicate.isString(value) && (value === HIDDEN || (value.startsWith(LABELLED) && value.endsWith(">")))

const isJsonObject = (value: Schema.Json): value is Schema.JsonObject => Predicate.isObject(value)

const isJsonArray = (value: Schema.Json): value is Schema.JsonArray => Array.isArray(value)

export const redact = (raw: Schema.Json, decoded: Schema.Json): Schema.Json => {
  if (Option.isSome(Secrets.referenceIn(raw))) return raw

  if (isHidden(decoded)) return HIDDEN

  if (isJsonArray(raw) && isJsonArray(decoded)) {
    return raw.map((each, index) => {
      const inner = decoded[index]

      return inner === undefined ? each : redact(each, inner)
    })
  }

  if (isJsonObject(raw) && isJsonObject(decoded)) {
    return Object.fromEntries(
      Object.entries(raw).map(([key, value]) => {
        const inner = decoded[key]

        return [key, inner === undefined ? value : redact(value, inner)]
      })
    )
  }

  return raw
}
