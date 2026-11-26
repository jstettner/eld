import type { Theme } from "@earendil-works/pi-coding-agent"
import { type Color, foregroundAnsi, rgbColor, type TerminalColorMode } from "@earendil-works/pi-tui"

type Appearance = Theme["appearance"]

type Rgb = readonly [number, number, number]

const fire: Record<Appearance, ReadonlyArray<Rgb>> = {
  dark: [[255, 214, 120], [250, 150, 70], [226, 82, 58], [160, 40, 52]],
  light: [[206, 132, 14], [214, 92, 24], [186, 52, 36], [128, 26, 42]]
}

export const ground: Record<Appearance, Color> = {
  dark: rgbColor(20, 19, 18),
  light: rgbColor(250, 248, 244)
}

const trigram = [
  "..........",
  "##########",
  "..........",
  "####..####",
  "..........",
  "##########"
]

const wordmark = [
  ".....#....#",
  ".##..#..###",
  "#..#.#.#..#",
  "####.#.#..#",
  "#....#.#..#",
  ".###.#..###"
]

const mix = (from: Rgb, to: Rgb, t: number): Color =>
  rgbColor(
    Math.round(from[0] + (to[0] - from[0]) * t),
    Math.round(from[1] + (to[1] - from[1]) * t),
    Math.round(from[2] + (to[2] - from[2]) * t)
  )

export const heat = (appearance: Appearance, t: number): Color => {
  const stops = fire[appearance]
  const scaled = Math.min(1, Math.max(0, t)) * (stops.length - 1)
  const index = Math.min(stops.length - 2, Math.floor(scaled))

  return mix(stops[index]!, stops[index + 1]!, scaled - index)
}

const filled = (pixels: ReadonlyArray<string>, x: number, y: number) => pixels[y]?.[x] === "#"

const glyph = (top: boolean, bottom: boolean) => top ? bottom ? "█" : "▀" : bottom ? "▄" : " "

const indices = (length: number) => Array.from({ length }, (_, index) => index)

const halfBlocks = (pixels: ReadonlyArray<string>, paint: (x: number, row: number, text: string) => string) =>
  indices(Math.ceil(pixels.length / 2)).map((row) =>
    indices(pixels[0]?.length ?? 0).map((x) => {
      const cell = glyph(filled(pixels, x, row * 2), filled(pixels, x, row * 2 + 1))

      return cell === " " ? cell : paint(x, row, cell)
    }).join("")
  )

const across = trigram[0]!.length - 1

const down = trigram.length / 2 - 1

const burning = (appearance: Appearance, mode: TerminalColorMode) => (x: number, row: number, text: string) =>
  `${foregroundAnsi(heat(appearance, (x / across) * 0.55 + (row / down) * 0.45), mode)}${text}\x1b[39m`

export const art = (appearance: Appearance, mode: TerminalColorMode, ink: (text: string) => string) => {
  const mark = halfBlocks(trigram, burning(appearance, mode))
  const word = halfBlocks(wordmark, (_x, _row, text) => ink(text))

  return mark.map((line, row) => `${line}   ${word[row]}`)
}
