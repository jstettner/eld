import {
  CustomEditor,
  type ExtensionAPI,
  type ExtensionContext,
  type InlineExtension,
  type KeybindingsManager,
  keyHint,
  keyText,
  rawKeyHint,
  type Theme
} from "@earendil-works/pi-coding-agent"
import {
  type EditorTheme,
  foregroundAnsi,
  type TUI,
  type TuiMouseEvent,
  type TuiMouseEventResult
} from "@earendil-works/pi-tui"
import { Option } from "effect"
import * as Layout from "./Layout.ts"
import * as Mark from "./Mark.ts"
import * as Prompt from "./Prompt.ts"
import * as Scanner from "./Scanner.ts"

const hints = () => [
  keyHint("app.interrupt", "interrupt"),
  rawKeyHint(`${keyText("app.clear")}/${keyText("app.exit")}`, "clear/exit"),
  rawKeyHint("/", "commands"),
  rawKeyHint("!", "bash")
]

const header = (theme: Theme) => ({
  render: (width: number) => [
    "",
    ...Layout.centered(width, Mark.art(theme.appearance, theme.getColorMode(), (text) => theme.fg("text", text))),
    "",
    ...Layout.flow(width, hints(), theme.fg("dim", " · ")).flatMap((line) => Layout.centered(width, [line])),
    ""
  ],
  invalidate: () => {}
})

const ideas = [
  "What's on my plate this week?",
  "Remind me what I promised to do today",
  "Draft a reply to the last message",
  "What did we decide about the trip?",
  "Summarize what happened while I was away"
]

const inserted = 3

const more = (theme: Theme, arrow: string, hidden: number) =>
  hidden > 0 ? theme.fg("muted", `${arrow} ${hidden} more  `) : ""

const describe = (pi: ExtensionAPI, ctx: ExtensionContext) => {
  const theme = ctx.ui.theme
  const model = ctx.model
  const level = pi.getThinkingLevel()
  const named = model === undefined ? "" : ` ${theme.fg("text", model.name)} ${theme.fg("muted", model.provider)}`

  return `  ${theme.fg("accent", "eld")} ${named}${theme.fg("dim", " · ")}${theme.getThinkingBorderColor(level)(level)}`
}

const status = (theme: Theme, width: number, frame: Option.Option<number>) =>
  Option.match(frame, {
    onNone: () =>
      Layout.spread(
        width,
        "",
        `${keyHint("app.thinking.cycle", "thinking")}   ${keyHint("app.model.select", "model")} `
      ),
    onSome: (at) =>
      Layout.spread(
        width,
        ` ${Scanner.draw(at, theme.appearance, theme.getColorMode())}  ${theme.fg("text", keyText("app.interrupt"))} ${
          theme.fg("muted", "interrupt")
        }`,
        ""
      )
  })

class PromptEditor extends CustomEditor {
  private bottom = ""
  private typed = 0
  private readonly pi: ExtensionAPI
  private readonly ctx: ExtensionContext
  private readonly pulse: () => Option.Option<number>
  private readonly idea = ideas[Math.floor(Math.random() * ideas.length)] ?? ""

  constructor(
    tui: TUI,
    theme: EditorTheme,
    keybindings: KeybindingsManager,
    pi: ExtensionAPI,
    ctx: ExtensionContext,
    pulse: () => Option.Option<number>
  ) {
    super(tui, theme, keybindings, { paddingX: Prompt.padding })
    this.pi = pi
    this.ctx = ctx
    this.pulse = pulse
  }

  override setPaddingX(padding: number): void {
    super.setPaddingX(Math.max(Prompt.padding, padding))
  }

  private get background() {
    return this.ctx.ui.theme.getBgAnsi("userMessageBg")
  }

  private ink(text: string) {
    const theme = this.ctx.ui.theme

    return Option.match(this.pulse(), {
      onNone: () => this.borderColor(text),
      onSome: (frame) => Scanner.pulse(frame, theme.appearance, theme.getColorMode())(text)
    })
  }

  private get edge() {
    return this.ink(Prompt.bar)
  }

  protected override renderTopBorder(width: number, hidden: number): string {
    return Prompt.row(width, this.background, this.edge, "", more(this.ctx.ui.theme, "↑", hidden))
  }

  protected override renderBottomBorder(width: number, hidden: number): string {
    this.bottom = Prompt.row(
      width,
      this.background,
      this.edge,
      describe(this.pi, this.ctx),
      more(this.ctx.ui.theme, "↓", hidden)
    )

    return this.bottom
  }

  override render(width: number): string[] {
    const lines = super.render(width)
    const bottom = lines.indexOf(this.bottom)

    if (bottom < 1) return lines

    const theme = this.ctx.ui.theme
    const empty = this.getText() === ""
    const shade = foregroundAnsi(theme.colors.userMessageBg, theme.getColorMode())

    this.typed = bottom - 1

    return [
      lines[0] ?? "",
      ...lines.slice(1, bottom).map((line, index) =>
        Prompt.content(
          this.background,
          this.edge,
          empty && index === 0
            ? Prompt.hinted(line, `Ask anything… "${this.idea}"`, width, (text) => theme.fg("dim", text))
            : line
        )
      ),
      Prompt.row(width, this.background, this.edge, "", ""),
      this.bottom,
      Prompt.base(width, this.ink(Prompt.foot), shade),
      status(theme, width, this.pulse()),
      ...lines.slice(bottom + 1)
    ]
  }

  override handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.y <= this.typed) return super.handleMouse(event)

    if (event.y <= this.typed + 1 + inserted) return { handled: true, focus: true }

    return super.handleMouse({ ...event, y: event.y - inserted })
  }
}

const style = (pi: ExtensionAPI) => {
  let since = Option.none<number>()
  let ticker = Option.none<ReturnType<typeof setInterval>>()
  let screen = Option.none<TUI>()

  const redraw = () => {
    if (Option.isSome(screen)) screen.value.requestRender()
  }

  const settle = () => {
    if (Option.isSome(ticker)) clearInterval(ticker.value)

    ticker = Option.none()
    since = Option.none()
    redraw()
  }

  const pulse = () => Option.map(since, (start) => Scanner.at(Date.now() - start))

  pi.on("agent_start", () => {
    if (Option.isNone(screen)) return

    settle()
    since = Option.some(Date.now())
    ticker = Option.some(setInterval(redraw, Scanner.interval))
  })

  pi.on("agent_settled", settle)

  pi.on("session_shutdown", () => {
    settle()
    screen = Option.none()
  })

  pi.on("session_start", (_event, ctx) => {
    if (!ctx.hasUI) return

    ctx.ui.setTitle("☲ eld")
    ctx.ui.setHeader((_tui, current) => header(current))
    ctx.ui.setWorkingVisible(false)
    ctx.ui.setEditorComponent((tui, editorTheme, keybindings) => {
      screen = Option.some(tui)

      return new PromptEditor(tui, editorTheme, keybindings, pi, ctx, pulse)
    })
  })
}

export const extension: InlineExtension = { name: "eld", factory: style, hidden: true }
