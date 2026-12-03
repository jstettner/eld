import { Option, Schema } from "effect"
import { Time } from "eld"

export const Stamp = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)).pipe(
  Schema.brand("CreatedStamp")
)

export type Stamp = typeof Stamp.Type

export const Window = Schema.Struct({ from: Time.EpochMillis, to: Time.EpochMillis }).annotate({
  identifier: "StampWindow"
})

export type Window = typeof Window.Type

const LINE = /^created:[ \t]*(.*)$/m

const FRONTMATTER = /^---\n[\s\S]*?\n---/

const SLACK = 2 * 60_000

const parsed = (value: string): Option.Option<Time.EpochMillis> => {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/.exec(value.trim())

  if (match === null) return Option.none()

  const [, year, month, day, hour, minute] = match

  return Option.some(
    Time.EpochMillis.make(
      new Date(Number(year), Number(month) - 1, Number(day), Number(hour ?? 0), Number(minute ?? 0)).getTime()
    )
  )
}

export const createdAt = (text: string): Option.Option<Time.EpochMillis> => {
  const frontmatter = FRONTMATTER.exec(text)

  if (frontmatter === null) return Option.none()

  const current = LINE.exec(frontmatter[0])

  return current === null ? Option.none() : parsed(current[1] ?? "")
}

export const correct = (
  text: string,
  born: Stamp,
  run: Window
): Option.Option<string> => {
  const frontmatter = FRONTMATTER.exec(text)

  if (frontmatter === null) return Option.none()

  const current = LINE.exec(frontmatter[0])

  if (current === null) return Option.none()

  const plausible = Option.exists(
    parsed(current[1] ?? ""),
    (at) => at >= run.from - SLACK - 60_000 && at <= run.to + SLACK
  )

  if (plausible) return Option.none()

  return Option.some(text.replace(frontmatter[0], frontmatter[0].replace(LINE, `created: ${born}`)))
}
