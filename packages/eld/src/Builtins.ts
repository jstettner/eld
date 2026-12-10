import {
  createCodemodeExtension,
  createMcpExtension,
  createToolSearchExtension,
  type InlineExtension
} from "@earendil-works/pi-coding-agent"
import type * as Settings from "./Settings/Settings.ts"

const CODEMODE_TOOL = "codemode"

const codemodeExtension = (activate: boolean): InlineExtension => ({
  name: "eld-codemode",
  hidden: true,
  factory: (pi) => {
    createCodemodeExtension()(pi)

    if (activate) {
      pi.on("session_start", () => {
        const active = pi.getActiveTools()

        if (!active.includes(CODEMODE_TOOL)) pi.setActiveTools([...active, CODEMODE_TOOL])
      })
    }
  }
})

export const extensions = (session: Settings.Session): ReadonlyArray<InlineExtension> => [
  codemodeExtension(session.tools === undefined),
  ...(session.mcp === true
    ? [
      { name: "eld-tool-search", hidden: true, factory: createToolSearchExtension() },
      { name: "eld-mcp", hidden: true, factory: createMcpExtension() }
    ]
    : [])
]
