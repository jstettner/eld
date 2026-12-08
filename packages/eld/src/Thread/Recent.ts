import { Array, DateTime, Option, Order, Schema } from "effect"
import * as Job from "../Job/Job.ts"
import * as Time from "../Time.ts"

const Role = Schema.Literals(["user", "assistant"])

type Role = typeof Role.Type

export const Excerpt = Schema.NonEmptyString.pipe(Schema.brand("RecentExcerpt"))

export type Excerpt = typeof Excerpt.Type

export const Section = Schema.NonEmptyString.pipe(Schema.brand("RecentSection"))

export type Section = typeof Section.Type

export const Turn = Schema.Struct({
  session: Job.SessionName,
  at: Time.EpochMillis,
  role: Role,
  text: Excerpt
}).annotate({ identifier: "RecentTurn" })

export type Turn = typeof Turn.Type

export const WINDOW = Time.Minutes.make(6 * 60)

const MAX_TURNS = 12

const MAX_TEXT = 320

const MAX_CHARS = 2400

const LineType = Schema.String.pipe(Schema.brand("SessionLineType"))

const RawTimestamp = Schema.String.pipe(Schema.brand("SessionLineTimestamp"))

const RawRole = Schema.String.pipe(Schema.brand("SessionMessageRole"))

const ProviderName = Schema.String.pipe(Schema.brand("SessionProvider"))

const PartType = Schema.String.pipe(Schema.brand("SessionPartType"))

const PartText = Schema.String.pipe(Schema.brand("SessionPartText"))

const Part = Schema.Struct({
  type: PartType,
  text: Schema.optionalKey(PartText)
})

const Content = Schema.Union([PartText, Schema.Array(Part)])

const Message = Schema.Struct({
  role: RawRole,
  provider: Schema.optionalKey(ProviderName),
  content: Schema.optionalKey(Content)
})

const Line = Schema.Struct({
  type: LineType,
  timestamp: Schema.optionalKey(RawTimestamp),
  message: Schema.optionalKey(Message)
})

const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(Line))

const decodeRole = Schema.decodeUnknownOption(Role)

const isPartText = Schema.is(PartText)

const textOf = (content: Option.Option<typeof Content.Type>): string =>
  Option.match(content, {
    onNone: () => "",
    onSome: (value) =>
      isPartText(value)
        ? value
        : value.flatMap((part) => (part.type === "text" && part.text !== undefined ? [part.text] : [])).join(" ")
  })

const clean = (raw: string): Option.Option<Excerpt> => {
  const collapsed = raw.replace(/\s+/g, " ").trim()

  if (collapsed === "") return Option.none()

  return Option.some(
    Excerpt.make(collapsed.length <= MAX_TEXT ? collapsed : `${collapsed.slice(0, MAX_TEXT - 1).trimEnd()}…`)
  )
}

const timeOf = (raw: Option.Option<typeof RawTimestamp.Type>): Option.Option<Time.EpochMillis> =>
  Option.flatMap(
    raw,
    (value) => Option.map(DateTime.make(value), (instant) => Time.EpochMillis.make(DateTime.toEpochMillis(instant)))
  )

export const extract = (
  session: Job.SessionName,
  lines: ReadonlyArray<string>,
  since: Time.EpochMillis,
  until: Time.EpochMillis
): ReadonlyArray<Turn> => {
  const turns: Array<Turn> = []

  for (const raw of lines) {
    const parsed = decodeLine(raw)

    if (Option.isNone(parsed)) continue

    const entry = parsed.value

    if (entry.type !== "message" || entry.message === undefined) continue

    if (entry.message.provider === "eld") continue

    const role = decodeRole(entry.message.role)
    const at = timeOf(Option.fromNullishOr(entry.timestamp))

    if (Option.isNone(role) || Option.isNone(at)) continue

    if (at.value < since || at.value > until) continue

    const text = clean(textOf(Option.fromNullishOr(entry.message.content)))

    if (Option.isNone(text)) continue

    const turn: Turn = { session, at: at.value, role: role.value, text: text.value }
    const previous = turns[turns.length - 1]

    if (previous !== undefined && previous.role === "assistant" && turn.role === "assistant") {
      turns[turns.length - 1] = turn
    } else {
      turns.push(turn)
    }
  }

  return turns
}

const byTime = Order.mapInput(Order.Number, (turn: Turn) => turn.at)

export const select = (turns: ReadonlyArray<Turn>): ReadonlyArray<Turn> => {
  const sorted = Array.sort(turns, byTime)
  const recent = sorted.slice(-MAX_TURNS)
  const kept: Array<Turn> = []
  let chars = 0

  for (let index = recent.length - 1; index >= 0; index -= 1) {
    const turn = recent[index]
    const cost = turn.session.length + turn.text.length + 24

    if (kept.length > 0 && chars + cost > MAX_CHARS) break

    kept.push(turn)
    chars += cost
  }

  return kept.toReversed()
}

const clock = (at: Time.EpochMillis, zone: DateTime.TimeZone): string =>
  Option.match(DateTime.make(at), {
    onNone: () => new Date(at).toISOString(),
    onSome: (utc) => DateTime.format(DateTime.setZone(utc, zone), { timeStyle: "short", locale: "en-US" })
  })

export const format = (turns: ReadonlyArray<Turn>, zone: DateTime.TimeZone): Option.Option<Section> => {
  const chosen = select(turns)

  if (chosen.length === 0) return Option.none()

  const body = chosen.map((turn) => `- [${turn.session}, ${clock(turn.at, zone)}] ${turn.role}: ${turn.text}`).join(
    "\n"
  )

  return Option.some(Section.make(`## Recent activity in other sessions\n\n${body}`))
}

export const appendToPrompt = (base: Job.Prompt, section: Option.Option<Section>): Job.Prompt =>
  Option.match(section, {
    onNone: () => base,
    onSome: (text) => Job.Prompt.make(`${base}\n\n${text}`)
  })
