import type { Theme } from "@earendil-works/pi-coding-agent"
import { type Color, foregroundAnsi, mixColors, type TerminalColorMode } from "@earendil-works/pi-tui"
import * as Mark from "./Mark.ts"

type Appearance = Theme["appearance"]

const span = 8

const restAtEnd = 9

const restAtStart = 30

const trail = 6

const faintest = 0.3

const unlit = 0.55

const cycle = span + restAtEnd + (span - 1) + restAtStart

export const interval = 40

type Sweep = {
  readonly lead: number
  readonly forward: boolean
  readonly resting: boolean
  readonly step: number
  readonly steps: number
}

const sweep = (frame: number): Sweep => {
  const at = ((frame % cycle) + cycle) % cycle
  const back = at - span - restAtEnd

  if (at < span) return { lead: at, forward: true, resting: false, step: at, steps: span }

  if (back < 0) return { lead: span - 1, forward: true, resting: true, step: at - span, steps: restAtEnd }

  if (back < span - 1) return { lead: span - 2 - back, forward: false, resting: false, step: back, steps: span - 1 }

  return { lead: 0, forward: false, resting: true, step: back - (span - 1), steps: restAtStart }
}

export const cells = (frame: number): ReadonlyArray<number> => {
  const state = sweep(frame)

  return Array.from({ length: span }, (_, cell) => {
    const behind = state.forward ? state.lead - cell : cell - state.lead

    if (state.resting) return behind + state.step

    return behind >= 0 && behind < trail ? behind : -1
  })
}

const glow = (frame: number) => {
  const state = sweep(frame)
  const progress = Math.min(1, state.step / Math.max(1, state.resting ? state.steps : state.steps - 1))

  return state.resting ? Math.max(faintest, 1 - progress * (1 - faintest)) : faintest + progress * (1 - faintest)
}

const brightest = [1, 0.9]

const strength = (index: number) => brightest[index] ?? 0.65 ** (index - 1)

const lit = (appearance: Appearance, index: number): Color =>
  mixColors(Mark.ground[appearance], Mark.heat(appearance, (index / trail) * 0.8), strength(index), "srgb")

const dark = (appearance: Appearance, frame: number): Color =>
  mixColors(Mark.ground[appearance], Mark.heat(appearance, 0.45), unlit * glow(frame), "srgb")

const beat = (appearance: Appearance, frame: number): Color =>
  mixColors(Mark.ground[appearance], Mark.heat(appearance, 0), glow(frame), "srgb")

export const pulse = (frame: number, appearance: Appearance, mode: TerminalColorMode) => (text: string) =>
  `${foregroundAnsi(beat(appearance, frame), mode)}${text}\x1b[39m`

export const at = (elapsed: number) => Math.floor(Math.max(0, elapsed) / interval)

export const draw = (frame: number, appearance: Appearance, mode: TerminalColorMode) =>
  cells(frame).map((index) =>
    index >= 0 && index < trail
      ? `${foregroundAnsi(lit(appearance, index), mode)}■\x1b[39m`
      : `${foregroundAnsi(dark(appearance, frame), mode)}⬝\x1b[39m`
  ).join("")
