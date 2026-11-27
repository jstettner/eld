import { Option, Record, Result, Schema } from "effect"
import { Thread } from "eld"
import { Handle } from "./Config.ts"
import type * as Config from "./Config.ts"
import * as Wire from "./Wire.ts"

const reasons = {
  notNew: "not a new message",
  fromEld: "sent by eld",
  reaction: "a reaction eld doesn't pass on",
  noText: "no text",
  noChat: "no chat",
  group: "a group chat",
  notAllowed: "a sender not on the allowlist"
}

const Why = Schema.Literals(Record.keys(reasons))

type Why = typeof Why.Type

const reactions = {
  love: "loved",
  like: "liked",
  dislike: "disliked",
  laugh: "laughed at",
  emphasize: "emphasized",
  question: "questioned"
}

const Reaction = Schema.Literals(Record.keys(reactions))

export const Said = Schema.TaggedUnion({
  Text: { text: Thread.Text },
  Reply: { text: Thread.Text, to: Wire.MessageGuid },
  Reaction: { reaction: Reaction, to: Wire.MessageGuid }
})

export type Said = typeof Said.Type

export const Decision = Schema.TaggedUnion({
  Ignore: { why: Why },
  Answer: { chat: Wire.ChatGuid, thread: Thread.Name, sender: Handle, said: Said }
})

export type Decision = typeof Decision.Type

export const describe = (why: Why): string => reasons[why]

const ignore = (why: Why) => Decision.cases.Ignore.make({ why })

const decodeHandle = Schema.decodeUnknownOption(Handle)

const decodeReaction = Schema.decodeUnknownOption(Reaction)

const isGroup = (chat: Wire.ChatGuid): boolean => chat.includes(";+;")

const saidOf = (message: Wire.Message): Result.Result<Said, Why> => {
  if (message.associatedMessageType !== undefined && message.associatedMessageType !== null) {
    const reaction = decodeReaction(message.associatedMessageType)
    const associated = Option.fromNullishOr(message.associatedMessageGuid)

    if (Option.isNone(reaction) || Option.isNone(associated)) return Result.fail("reaction")

    return Result.succeed(Said.cases.Reaction.make({ reaction: reaction.value, to: Wire.target(associated.value) }))
  }

  const body = message.text?.trim() ?? ""

  if (body === "") return Result.fail("noText")

  const text = Thread.Text.make(body)

  return Result.succeed(
    Option.match(Option.fromNullishOr(message.threadOriginatorGuid), {
      onNone: () => Said.cases.Text.make({ text }),
      onSome: (to) => Said.cases.Reply.make({ text, to })
    })
  )
}

export const decide = (
  type: typeof Wire.EventType.Type,
  message: Option.Option<Wire.Message>,
  allow: ReadonlyArray<Config.Handle>
): Decision => {
  if (type !== "new-message" || Option.isNone(message)) return ignore("notNew")

  const { isFromMe, chats, handle } = message.value

  if (isFromMe) return ignore("fromEld")

  const said = saidOf(message.value)

  if (Result.isFailure(said)) return ignore(said.failure)

  const chat = chats?.[0]?.guid

  if (chat === undefined) return ignore("noChat")

  if (isGroup(chat)) return ignore("group")

  const sender = Option.flatMap(Option.fromNullishOr(handle?.address), (address) => decodeHandle(address.toLowerCase()))

  if (Option.isNone(sender) || !allow.includes(sender.value)) return ignore("notAllowed")

  return Decision.cases.Answer.make({
    chat,
    thread: Thread.nameOf(sender.value),
    sender: sender.value,
    said: said.success
  })
}

export const original = (said: Said): Option.Option<Wire.MessageGuid> =>
  Said.match(said, {
    Text: () => Option.none(),
    Reply: ({ to }) => Option.some(to),
    Reaction: ({ to }) => Option.some(to)
  })

const QUOTE = 280

const quoted = (message: Wire.Message): Option.Option<string> =>
  Option.map(Option.filter(Option.fromNullishOr(message.text?.trim()), (text) => text !== ""), (text) => {
    const whose = message.isFromMe ? "your" : "their"
    const shown = text.length > QUOTE ? `${text.slice(0, QUOTE).trimEnd()}…` : text

    return `${whose} message “${shown}”`
  })

const referenceTo = (to: Option.Option<Wire.Message>): string =>
  Option.getOrElse(Option.flatMap(to, quoted), () => "an earlier message")

export const text = (said: Said, to: Option.Option<Wire.Message>): Thread.Text =>
  Said.match(said, {
    Text: (plain) => plain.text,
    Reply: (reply) => Thread.Text.make(`[Replying to ${referenceTo(to)}]\n\n${reply.text}`),
    Reaction: ({ reaction }) => Thread.Text.make(`[They ${reactions[reaction]} ${referenceTo(to)}]`)
  })
