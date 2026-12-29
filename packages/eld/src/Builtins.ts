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

export type McpMode = "configured" | "registered" | "disabled"

export const forMode = (options: {
  readonly activateCodemode: boolean
  readonly mcp: McpMode
}): ReadonlyArray<InlineExtension> => [
  codemodeExtension(options.activateCodemode),
  ...(options.mcp === "disabled"
    ? []
    : [
      { name: "eld-tool-search", hidden: true, factory: createToolSearchExtension() },
      {
        name: "eld-mcp",
        hidden: true,
        factory: options.mcp === "configured"
          ? createMcpExtension()
          : createMcpExtension({ loadConfig: () => ({ servers: [], errors: [] }) })
      }
    ])
]

export const extensions = (session: Settings.Session): ReadonlyArray<InlineExtension> =>
  forMode({
    activateCodemode: session.tools === undefined,
    mcp: session.mcp === true ? "configured" : "disabled"
  })
