import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { Layer, ManagedRuntime, Option, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { Extension, Thread } from "eld"
import { Home } from "eld/Home"
import * as Listeners from "eld/Listeners"
import { Type } from "typebox"

const runtime = ManagedRuntime.make(
  Home.layer.pipe(Layer.provideMerge(NodeServices.layer), Layer.provideMerge(FetchHttpClient.layer))
)

const Call = Schema.Struct({ to: Schema.optionalKey(Extension.Recipient), text: Thread.Text })

const decodeCall = Schema.decodeUnknownSync(Call)

export default function(pi: ExtensionAPI) {
  pi.on("session_shutdown", () => runtime.dispose())

  pi.registerTool({
    name: "send_message",
    label: "Send a message",
    description:
      "Texts someone over iMessage through eld's listener. Leave out `to` to text the user. Only people on eld's allowlist can be texted. When they reply, their chat sees what you sent.",
    parameters: Type.Object({
      to: Type.Optional(Type.String({ description: "A phone number (+15551234567) or email on the allowlist" })),
      text: Type.String({ description: "What to send, in plain text" })
    }),
    async execute(_id, params) {
      const call = decodeCall(params)

      await runtime.runPromise(Listeners.send(Option.fromNullishOr(call.to), call.text))

      return { content: [{ type: "text", text: "Sent." }], details: undefined }
    }
  })
}
