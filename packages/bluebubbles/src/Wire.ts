import { Schema } from "effect"

export const MessageGuid = Schema.String.pipe(Schema.brand("MessageGuid"))

export type MessageGuid = typeof MessageGuid.Type

const AssociatedGuid = Schema.String.pipe(Schema.brand("AssociatedMessageGuid"))

export const target = (associated: typeof AssociatedGuid.Type): MessageGuid =>
  MessageGuid.make(associated.replace(/^(?:p:\d+\/|bp:)/, ""))

export const ChatGuid = Schema.NonEmptyString.pipe(Schema.brand("ChatGuid"))

export type ChatGuid = typeof ChatGuid.Type

const Address = Schema.NonEmptyString.pipe(Schema.brand("Address"))

const Body = Schema.String.pipe(Schema.brand("MessageBody"))

export const EventType = Schema.String.pipe(Schema.brand("EventType"))

export const Event = Schema.Struct({ type: EventType, data: Schema.Unknown }).annotate({
  identifier: "BlueBubblesEvent"
})

export type Event = typeof Event.Type

const FromMe = Schema.Boolean.pipe(Schema.brand("FromMe"))

const ReactionType = Schema.Union([Schema.String, Schema.Finite]).pipe(Schema.brand("ReactionType"))

const SentAt = Schema.Int.pipe(Schema.brand("MessageSentAt"))

export const Message = Schema.Struct({
  guid: MessageGuid,
  dateCreated: Schema.optionalKey(Schema.NullOr(SentAt)),
  text: Schema.optionalKey(Schema.NullOr(Body)),
  isFromMe: FromMe,
  handle: Schema.optionalKey(Schema.NullOr(Schema.Struct({ address: Address }))),
  chats: Schema.optionalKey(Schema.Array(Schema.Struct({ guid: ChatGuid }))),
  associatedMessageType: Schema.optionalKey(Schema.NullOr(ReactionType)),
  associatedMessageGuid: Schema.optionalKey(Schema.NullOr(AssociatedGuid)),
  threadOriginatorGuid: Schema.optionalKey(Schema.NullOr(MessageGuid))
}).annotate({ identifier: "BlueBubblesMessage" })

export type Message = typeof Message.Type

export const Fetched = Schema.Struct({ data: Message })

const WebhookId = Schema.Int.pipe(Schema.brand("WebhookId"))

export const WebhookUrl = Schema.String.check(Schema.isPattern(/^https?:\/\/\S+$/)).pipe(Schema.brand("WebhookUrl"))

export type WebhookUrl = typeof WebhookUrl.Type

export const Webhook = Schema.Struct({ id: WebhookId, url: WebhookUrl }).annotate({
  identifier: "BlueBubblesWebhook"
})

export type Webhook = typeof Webhook.Type

export const Webhooks = Schema.Struct({ data: Schema.Array(Webhook) })

export const Created = Schema.Struct({ data: Webhook })

export const Found = Schema.Struct({ data: Schema.Array(Schema.Unknown) })
