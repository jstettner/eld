import { Option, Schema } from "effect"
import { createHash } from "node:crypto"

export const CallKey = Schema.String.pipe(Schema.brand("RepeatCallKey"))

export type CallKey = typeof CallKey.Type

export const Digest = Schema.String.pipe(Schema.brand("RepeatResultDigest"))

export type Digest = typeof Digest.Type

export const Call = Schema.Struct({ key: CallKey, result: Digest }).annotate({ identifier: "RepeatCall" })

export type Call = typeof Call.Type

export const Refusal = Schema.NonEmptyString.pipe(Schema.brand("RepeatRefusal"))

export type Refusal = typeof Refusal.Type

const ALLOWED = 2

export const Arguments = Schema.String.pipe(Schema.brand("RepeatArguments"))

export type Arguments = typeof Arguments.Type

export const keyOf = (tool: string, input: Arguments): CallKey => CallKey.make(`${tool} ${input}`)

export const digestOf = (output: string): Digest => Digest.make(createHash("sha256").update(output).digest("hex"))

export const repeated = (history: ReadonlyArray<Call>, key: CallKey): Option.Option<Refusal> => {
  const earlier = history.filter((call) => call.key === key)
  const first = earlier[0]

  return earlier.length >= ALLOWED && first !== undefined && earlier.every((call) => call.result === first.result)
    ? Option.some(
      Refusal.make(
        `You already made this exact call ${earlier.length} times and got the same result each time. Don't run it again: answer with what you have, or try something different.`
      )
    )
    : Option.none()
}
