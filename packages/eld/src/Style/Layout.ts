import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui"

const indent = (width: number, content: number) => " ".repeat(Math.max(0, Math.floor((width - content) / 2)))

export const centered = (width: number, block: ReadonlyArray<string>) => {
  const pad = indent(width, Math.max(0, ...block.map(visibleWidth)))

  return block.map((line) => truncateToWidth(`${pad}${line}`, width, ""))
}

export const flow = (width: number, items: ReadonlyArray<string>, separator: string) => {
  const lines: Array<string> = []

  for (const item of items) {
    const joined = `${lines.at(-1)}${separator}${item}`

    if (lines.length > 0 && visibleWidth(joined) <= width) lines[lines.length - 1] = joined
    else lines.push(item)
  }

  return lines
}

export const spread = (width: number, left: string, right: string) => {
  const fittedRight = truncateToWidth(right, Math.max(0, width - 1), "")
  const fittedLeft = truncateToWidth(left, Math.max(0, width - visibleWidth(fittedRight) - 1), "")
  const gap = Math.max(0, width - visibleWidth(fittedLeft) - visibleWidth(fittedRight))

  return `${fittedLeft}${" ".repeat(gap)}${fittedRight}`
}
