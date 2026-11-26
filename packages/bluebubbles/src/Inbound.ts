import { Option, Schema } from "effect"
import { Thread } from "eld"
import { Handle } from "./Config.ts"
import type * as Config from "./Config.ts"
import * as Wire from "./Wire.ts"

const reasons = {
  notNew: "not a new message",
  fromEld: "sent by eld",
  reaction: "a reaction",
  noText: "no text",
  noChat: "no chat",
  group: "a group chat",
  notAllowed: "a sender not on the allowlist"
}

const Why = Schema.Literals(["notNew", "fromEld", "reaction", "noText", "noChat", "group", "notAllowed"])

export const Decision = Schema.TaggedUnion({
  Ignore: { why: Why },
  Answer: { chat: Wire.ChatGuid, thread: Thread.Name, sender: Handle, text: Thread.Text }
})

export type Decision = typeof Decision.Type

export const describe = (why: typeof Why.Type): string => reasons[why]

const ignore = (why: typeof Why.Type) => Decision.cases.Ignore.make({ why })

const decodeHandle = Schema.decodeUnknownOption(Handle)

const isGroup = (chat: Wire.ChatGuid): boolean => chat.includes(";+;")

export const decide = (
  type: typeof Wire.EventType.Type,
  message: Option.Option<Wire.Message>,
  allow: ReadonlyArray<Config.Handle>
): Decision => {
  if (type !== "new-message" || Option.isNone(message)) return ignore("notNew")

  const { isFromMe, associatedMessageType, text, chats, handle } = message.value

  if (isFromMe) return ignore("fromEld")

  if (associatedMessageType !== undefined && associatedMessageType !== null) return ignore("reaction")

  const body = text?.trim() ?? ""

  if (body === "") return ignore("noText")

  const chat = chats?.[0]?.guid

  if (chat === undefined) return ignore("noChat")

  if (isGroup(chat)) return ignore("group")

  const sender = Option.flatMap(Option.fromNullishOr(handle?.address), (address) => decodeHandle(address.toLowerCase()))

  if (Option.isNone(sender) || !allow.includes(sender.value)) return ignore("notAllowed")

  return Decision.cases.Answer.make({
    chat,
    thread: Thread.nameOf(sender.value),
    sender: sender.value,
    text: Thread.Text.make(body)
  })
}
