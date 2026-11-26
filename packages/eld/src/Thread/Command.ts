import { Option, Record, Schema } from "effect"
import * as Settings from "../Settings/Settings.ts"
import * as Thread from "./Thread.ts"

export const Command = Schema.TaggedUnion({
  New: {},
  Status: {}
})

export type Command = typeof Command.Type

const commands: Readonly<Record<string, Command>> = {
  "/new": Command.cases.New.make({}),
  "/status": Command.cases.Status.make({})
}

export const parse = (text: Thread.Text): Option.Option<Command> => Record.get(commands, text.trim().toLowerCase())

export const Tokens = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand("Tokens"))

export const Messages = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand("MessageCount"))

export const Context = Schema.TaggedUnion({
  Known: { tokens: Tokens, window: Tokens },
  Unknown: {}
})

export type Context = typeof Context.Type

export const Status = Schema.Struct({
  model: Schema.optional(Settings.ModelName),
  thinking: Settings.Thinking,
  context: Context,
  messages: Messages
}).annotate({ identifier: "ThreadStatus" })

export type Status = typeof Status.Type

export const started = Thread.Reply.make("Started a new conversation.")

const count = (n: number) => n.toLocaleString("en-US")

export const describe = (status: Status): Thread.Reply =>
  Thread.Reply.make(
    [
      `model: ${status.model ?? "pi's default"}, thinking ${status.thinking}`,
      `context: ${
        Context.match(status.context, {
          Known: ({ tokens, window }) =>
            `${count(tokens)} of ${count(window)} tokens (${Math.round((tokens / window) * 100)}%)`,
          Unknown: () => "not known until the model answers once"
        })
      }`,
      `conversation: ${count(status.messages)} messages`
    ].join("\n")
  )
