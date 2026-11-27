import { renderFakeCursor, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui"
import { spread } from "./Layout.ts"

const reset = "\x1b[0m"

const backgroundOff = "\x1b[49m"

export const bar = "┃"

export const foot = "╹"

export const padding = 3

export const panel = (background: string, line: string) =>
  `${background}${line.replaceAll(reset, `${reset}${background}`)}${backgroundOff}`

const margin = " "

const inset = (background: string, line: string) =>
  line.endsWith(margin) ? `${panel(background, line.slice(0, -margin.length))}${margin}` : panel(background, line)

export const row = (width: number, background: string, edge: string, left: string, right: string) =>
  `${edge}${inset(background, `${spread(width - visibleWidth(edge) - margin.length, left, right)}${margin}`)}`

export const content = (background: string, edge: string, line: string) =>
  line.startsWith(" ") ? `${edge}${inset(background, line.slice(1))}` : inset(background, line)

const blankCursor = renderFakeCursor(" ")

export const hinted = (line: string, hint: string, width: number, paint: (text: string) => string) => {
  const trimmed = line.trimEnd()
  const focused = trimmed.endsWith(blankCursor)
  const typed = (focused ? trimmed.slice(0, -blankCursor.length) : trimmed).padEnd(padding)
  const room = width - visibleWidth(typed)
  const shown = truncateToWidth(hint, Math.max(0, room - padding), "…")
  const [first = " ", ...rest] = shown
  const drawn = focused ? `${renderFakeCursor(paint(first))}${paint(rest.join(""))}` : paint(shown)

  return `${typed}${drawn}${" ".repeat(Math.max(0, room - visibleWidth(drawn)))}`
}

export const base = (width: number, edge: string, shade: string) =>
  `${edge}${shade}${"▀".repeat(Math.max(0, width - visibleWidth(edge) - margin.length))}\x1b[39m${margin}`
