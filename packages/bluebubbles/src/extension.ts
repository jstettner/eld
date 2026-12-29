import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { Layer, Option, Result, Schema } from "effect"
import { Extension, Thread } from "eld"
import { Home } from "eld/Home"
import * as Relay from "eld/Relay"
import * as Signal from "eld/Signal/Signal"
import { Type } from "typebox"

const services = Home.layer.pipe(Layer.provideMerge(NodeServices.layer))

const Call = Schema.Struct({
  to: Schema.optionalKey(Extension.Recipient),
  text: Thread.Text,
  about: Schema.optionalKey(Schema.Array(Signal.Subject))
})

const decodeCall = Schema.decodeUnknownResult(Call)

export default function(pi: ExtensionAPI) {
  const runtime = Extension.runtime(pi, services)

  pi.registerTool({
    name: "send_message",
    label: "Send a message",
    description:
      "Texts someone over iMessage through eld's listener. Leave out `to` to text the user. Only people on eld's allowlist can be texted. When they reply, their chat sees what you sent. When the text is about something a signal or a source names (an email, an event, a task), list the specific item's or occurrence's subject in `about` (never a standing inventory or collection hub note when reporting one item from it): eld records that they were told, and refuses a second text about a subject nothing new has happened to.",
    parameters: Type.Object({
      to: Type.Optional(Type.String({ description: "A phone number (+15551234567) or email on the allowlist" })),
      text: Type.String({ description: "What to send, in plain text" }),
      about: Type.Optional(
        Type.Array(
          Type.String({
            description:
              "A subject for the specific item or occurrence being reported, such as gmail:account/id, vault:tasks/note.md, or vault:topics/list.md#item"
          })
        )
      )
    }),
    async execute(_id, params) {
      const call = decodeCall(params)

      if (Result.isFailure(call)) throw new Error(call.failure.message)

      await runtime.runPromise(
        Relay.send(Option.fromNullishOr(call.success.to), call.success.text, call.success.about ?? [])
      )

      return { content: [{ type: "text", text: "Sent." }], details: undefined }
    }
  })
}
