import { Schema } from "effect"
import type { Thread } from "eld"
import * as Config from "./Config.ts"
import type * as Trace from "./Trace.ts"
import * as Wire from "./Wire.ts"

export const Notice = Schema.NonEmptyString.pipe(Schema.brand("Notice"))

export type Notice = typeof Notice.Type

export type Message = Thread.Reply | Thread.Text | Notice | Trace.Text

export const Part = Schema.NonEmptyString.pipe(Schema.brand("OutboundPart"))

export type Part = typeof Part.Type

const LIMIT = 2000

const plain = (markdown: string): string =>
  markdown
    .replace(/```[a-z]*\n?([\s\S]*?)```/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1$2")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, "$1 ($2)")
    .trim()

export const parts = (text: string): ReadonlyArray<Part> => {
  const all = plain(text)
  const out: Array<Part> = []
  let rest = all

  while (rest.length > LIMIT) {
    const cut = Math.max(rest.lastIndexOf("\n", LIMIT), rest.lastIndexOf(" ", LIMIT))
    const at = cut > LIMIT / 2 ? cut : LIMIT

    out.push(Part.make(rest.slice(0, at).trim()))
    rest = rest.slice(at).trim()
  }

  return rest === "" ? out : [...out, Part.make(rest)]
}

export const Target = Schema.TaggedUnion({
  Direct: { chat: Wire.ChatGuid, to: Config.Handle },
  Group: { chat: Wire.ChatGuid, recipients: Schema.NonEmptyArray(Config.Handle) }
}).annotate({ identifier: "OutboundTarget" })

export type Target = typeof Target.Type

export const direct = (handle: Config.Handle): Target =>
  Target.cases.Direct.make({ chat: Wire.ChatGuid.make(`any;-;${handle}`), to: handle })
