import { Match, Result, Schema } from "effect"
import * as Memory from "./Memory.ts"

const Draft = Schema.String.pipe(Schema.brand("MemoryDraft"))

const Add = Schema.Struct({ action: Schema.Literal("add"), content: Draft })

const Patch = Schema.Struct({
  action: Schema.Literal("patch"),
  old_text: Memory.Excerpt,
  content: Memory.Replacement
})

const Remove = Schema.Struct({ action: Schema.Literal("remove"), old_text: Memory.Excerpt })

export const Call = Schema.Struct({
  target: Memory.Target,
  operations: Schema.Array(Schema.Union([Add, Patch, Remove]))
}).annotate({ identifier: "MemoryCall" })

export type Call = typeof Call.Type

const decodeEntry = Schema.decodeUnknownResult(Memory.Entry)

const operation = Match.type<Call["operations"][number]>().pipe(
  Match.discriminatorsExhaustive("action")({
    add: ({ content }) =>
      Result.match(decodeEntry(content.trim()), {
        onSuccess: (entry) => Result.succeed(Memory.Operation.cases.Add.make({ content: entry })),
        onFailure: () => Result.fail("an `add` needs non-empty `content`")
      }),
    patch: ({ old_text, content }) => Result.succeed(Memory.Operation.cases.Patch.make({ text: old_text, content })),
    remove: ({ old_text }) => Result.succeed(Memory.Operation.cases.Remove.make({ text: old_text }))
  })
)

export const operations = (call: Call): Result.Result<ReadonlyArray<Memory.Operation>, string> =>
  Result.all(call.operations.map(operation))
