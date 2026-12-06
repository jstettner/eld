import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { Extension } from "eld"
import { Home } from "eld/Home"
import { Directory } from "eld/Paths"
import { resolve } from "node:path"
import { Type } from "typebox"
import { Auth, Endpoints } from "./Auth.ts"
import * as Tools from "./Mail/Tools.ts"

const services = Auth.layer.pipe(
  Layer.provideMerge(Endpoints.layer),
  Layer.provideMerge(Home.layer),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(FetchHttpClient.layer)
)

export default function(pi: ExtensionAPI) {
  const runtime = Extension.runtime(pi, services)

  pi.registerTool({
    name: "mail_search",
    label: "Search Gmail",
    description:
      "Search Gmail messages with Gmail search syntax. Returns id, threadId, from, to, cc, subject, date, snippet, and labels.",
    parameters: Type.Object({
      query: Type.String({ description: "A Gmail search query, as in Gmail's search box" }),
      max: Type.Optional(
        Type.Integer({ minimum: 1, maximum: 500, description: "At most this many messages; default 20" })
      )
    }),
    async execute(_id, params) {
      return { content: [{ type: "text", text: await runtime.runPromise(Tools.search(params)) }], details: undefined }
    }
  })

  pi.registerTool({
    name: "mail_get",
    label: "Get Gmail message",
    description: "Read one Gmail message with its plain-text body and attachments list.",
    parameters: Type.Object({
      id: Type.String({ description: "Gmail message id" })
    }),
    async execute(_id, params) {
      return { content: [{ type: "text", text: await runtime.runPromise(Tools.get(params)) }], details: undefined }
    }
  })

  pi.registerTool({
    name: "mail_thread",
    label: "Get Gmail thread",
    description: "Read every message in a Gmail thread, oldest first, with bodies and attachments.",
    parameters: Type.Object({
      id: Type.String({ description: "Gmail thread id" })
    }),
    async execute(_id, params) {
      return { content: [{ type: "text", text: await runtime.runPromise(Tools.thread(params)) }], details: undefined }
    }
  })

  pi.registerTool({
    name: "mail_attachment",
    label: "Read Gmail attachment",
    description:
      "Read or save one attachment by its `part` id from `mail_get` or `mail_thread`. Returns `text` for text, PDF, and documents, or `path` for binaries, `out`, or truncated text.",
    parameters: Type.Object({
      id: Type.String({ description: "Gmail message id" }),
      part: Type.String({ description: "Attachment id from mail_get or mail_thread" }),
      out: Type.Optional(
        Type.String({ description: "Save the raw attachment to this file or directory instead of extracting text" })
      )
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const cwd = Directory.make(resolve(ctx.cwd))

      return {
        content: [{ type: "text", text: await runtime.runPromise(Tools.attachment(cwd, params)) }],
        details: undefined
      }
    }
  })

  pi.registerTool({
    name: "mail_send",
    label: "Send email",
    description: "Send a plain-text email from the Google account eld signs in as.",
    parameters: Type.Object({
      to: Type.Array(Type.String({ description: "Recipient email address" }), {
        minItems: 1,
        description: "Recipient addresses"
      }),
      subject: Type.String({ description: "Email subject" }),
      body: Type.String({ description: "Plain-text email body" }),
      cc: Type.Optional(Type.Array(Type.String({ description: "CC email address" }), { description: "CC addresses" })),
      bcc: Type.Optional(
        Type.Array(Type.String({ description: "BCC email address" }), { description: "BCC addresses" })
      )
    }),
    async execute(_id, params) {
      return { content: [{ type: "text", text: await runtime.runPromise(Tools.send(params)) }], details: undefined }
    }
  })

  pi.registerTool({
    name: "mail_reply",
    label: "Reply to email",
    description: "Reply in a message's thread; defaults to the sender unless `to` overrides recipients.",
    parameters: Type.Object({
      id: Type.String({ description: "Gmail message id to reply to" }),
      body: Type.String({ description: "Plain-text reply body" }),
      to: Type.Optional(
        Type.Array(Type.String({ description: "Recipient email address" }), {
          description: "Override recipients; defaults to Reply-To or From of the original message"
        })
      ),
      cc: Type.Optional(Type.Array(Type.String({ description: "CC email address" }), { description: "CC addresses" })),
      bcc: Type.Optional(
        Type.Array(Type.String({ description: "BCC email address" }), { description: "BCC addresses" })
      )
    }),
    async execute(_id, params) {
      return { content: [{ type: "text", text: await runtime.runPromise(Tools.reply(params)) }], details: undefined }
    }
  })

  pi.registerTool({
    name: "mail_labels",
    label: "List Gmail labels",
    description: "List Gmail's labels and their ids.",
    parameters: Type.Object({}),
    async execute() {
      return { content: [{ type: "text", text: await runtime.runPromise(Tools.labels()) }], details: undefined }
    }
  })

  pi.registerTool({
    name: "mail_label",
    label: "Change Gmail labels",
    description:
      "Add or remove labels on a Gmail message by name or id. Archive removes `INBOX`; read removes `UNREAD`.",
    parameters: Type.Object({
      id: Type.String({ description: "Gmail message id" }),
      add: Type.Optional(
        Type.Array(Type.String({ description: "Label name or id to add" }), { description: "Labels to add" })
      ),
      remove: Type.Optional(
        Type.Array(Type.String({ description: "Label name or id to remove" }), { description: "Labels to remove" })
      )
    }),
    async execute(_id, params) {
      return { content: [{ type: "text", text: await runtime.runPromise(Tools.label(params)) }], details: undefined }
    }
  })
}
