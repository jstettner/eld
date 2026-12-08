import { Schema } from "effect"
import * as Settings from "../Settings/Settings.ts"
import * as Signal from "../Signal/Signal.ts"
import * as Time from "../Time.ts"

export const Name = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9+._@-]{1,128}$/)).pipe(Schema.brand("ThreadName"))

export type Name = typeof Name.Type

export const nameOf = (raw: string): Name => Name.make(raw.replace(/[^A-Za-z0-9+._@-]/g, "_").slice(0, 128) || "_")

export const Text = Schema.NonEmptyString.pipe(Schema.brand("TurnText"))

export type Text = typeof Text.Type

export const ImageData = Schema.NonEmptyString.pipe(Schema.brand("ImageData"))

export type ImageData = typeof ImageData.Type

export const MimeType = Schema.String.check(Schema.isPattern(/^image\/[a-z0-9.+-]+$/i)).pipe(
  Schema.brand("ImageMimeType")
)

export type MimeType = typeof MimeType.Type

export const Image = Schema.Struct({
  data: ImageData,
  mimeType: MimeType
}).annotate({ identifier: "ThreadImage" })

export type Image = typeof Image.Type

export const Message = Schema.Struct({
  text: Text,
  images: Schema.Array(Image)
}).annotate({ identifier: "ThreadMessage" })

export type Message = typeof Message.Type

export const Reply = Schema.String.pipe(Schema.brand("Reply"))

export type Reply = typeof Reply.Type

export const Note = Schema.TaggedUnion({
  Sent: {
    at: Time.EpochMillis,
    text: Text,
    about: Schema.optional(Schema.Array(Signal.Subject))
  },
  Heard: { at: Time.EpochMillis, text: Text }
}).annotate({ identifier: "ThreadNote" })

export type Note = typeof Note.Type

export const origin = {
  provider: "eld",
  sent: "sent-from-elsewhere"
}

export const sentContext = (text: Text, about: ReadonlyArray<Signal.Subject>): string => {
  const header =
    "You sent this to the chat from another of your sessions, such as a scheduled job, not as a reply to a text. If they react to it, that's feedback on what deserves their attention: follow the eld skill's proactive reference."

  const prefix = about.length === 0
    ? `[${header}]`
    : `[${header} Subjects: ${about.join(", ")}]`

  return `${prefix}\n\n${text}`
}

export const Commands = Schema.Literals(["allowed", "denied"])

export type Commands = typeof Commands.Type

export const GroupTurn = Schema.Struct({
  thread: Name,
  members: Schema.Array(Settings.PersonName),
  message: Message,
  commands: Commands
}).annotate({ identifier: "ThreadGroupTurn" })

export type GroupTurn = typeof GroupTurn.Type

export const Steered = Schema.Boolean.pipe(Schema.brand("Steered"))

export type Steered = typeof Steered.Type

export const CallId = Schema.NonEmptyString.pipe(Schema.brand("ToolCallId"))

export type CallId = typeof CallId.Type

export const ToolInput = Schema.Unknown.pipe(Schema.brand("ToolInput"))

export type ToolInput = typeof ToolInput.Type

export const ToolOk = Schema.Boolean.pipe(Schema.brand("ToolOk"))

export type ToolOk = typeof ToolOk.Type

export const TurnEvent = Schema.TaggedUnion({
  ToolStarted: { id: CallId, tool: Settings.ToolName, input: ToolInput },
  ToolEnded: { id: CallId, tool: Settings.ToolName, ok: ToolOk }
}).annotate({ identifier: "ThreadTurnEvent" })

export type TurnEvent = typeof TurnEvent.Type

export type TurnObserver = (event: TurnEvent) => void
