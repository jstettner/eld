import { Array, Option, Schema } from "effect"

export const NotePath = Schema.String.check(Schema.isPattern(/\.md$/)).pipe(Schema.brand("NotePath"))

export type NotePath = typeof NotePath.Type

export const NoteText = Schema.String.pipe(Schema.brand("NoteText"))

export const Note = Schema.Struct({ path: NotePath, text: NoteText }).annotate({ identifier: "Note" })

export type Note = typeof Note.Type

const TaskStatus = Schema.NonEmptyString.pipe(Schema.brand("TaskStatus"))

const Day = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)).pipe(Schema.brand("Day"))

const Bullets = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand("LogBullets"))

const Links = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand("Links"))

const Kilobytes = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand("Kilobytes"))

export const Row = Schema.Struct({
  path: NotePath,
  status: Schema.optional(TaskStatus),
  created: Schema.optional(Day),
  lastLog: Schema.optional(Day),
  bullets: Bullets,
  inbound: Links,
  outbound: Links,
  kilobytes: Kilobytes
}).annotate({ identifier: "OverviewRow" })

export type Row = typeof Row.Type

const titleOf = (path: NotePath): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "")

const linksIn = (text: string): ReadonlyArray<string> =>
  Array.dedupe([...text.matchAll(/\[\[([^\]|#\n]+?)(?:\\?\|[^\]\n]*|#[^\]\n]*)?\]\]/g)].flatMap((match) => {
    const target = match[1]?.trim()

    return target === undefined || target === "" ? [] : [target]
  }))

const field = (text: string, name: string): Option.Option<string> =>
  Option.fromNullishOr(new RegExp(`^${name}:[ \\t]*(.*)$`, "m").exec(text)?.[1]?.trim()).pipe(
    Option.filter((value) => value !== "")
  )

const logDates = (text: string): ReadonlyArray<Day> => {
  const log = text.split(/^## Log[ \t]*$/m)[1]?.split(/^## /m)[0] ?? ""

  return [...log.matchAll(/^- (\d{4}-\d{2}-\d{2})/gm)].flatMap((match) =>
    match[1] === undefined ? [] : [Day.make(match[1])]
  )
}

type Day = typeof Day.Type

const decodeDay = Schema.decodeUnknownOption(Day)

export const rows = (notes: ReadonlyArray<Note>): ReadonlyArray<Row> => {
  const outgoing = new Map(notes.map((note) => [note.path, linksIn(note.text)]))
  const inbound = new Map<string, number>()

  for (const links of outgoing.values()) {
    for (const target of links) inbound.set(target, (inbound.get(target) ?? 0) + 1)
  }

  return notes.map((note) => {
    const dates = logDates(note.text)

    return {
      path: note.path,
      status: Option.getOrUndefined(Option.map(field(note.text, "Status"), TaskStatus.make)),
      created: Option.getOrUndefined(
        Option.flatMap(field(note.text, "created"), (created) => decodeDay(created.slice(0, 10)))
      ),
      lastLog: dates.at(-1),
      bullets: Bullets.make(dates.length),
      inbound: Links.make(inbound.get(titleOf(note.path)) ?? 0),
      outbound: Links.make(outgoing.get(note.path)?.length ?? 0),
      kilobytes: Kilobytes.make(Math.round(note.text.length / 102.4) / 10)
    }
  })
}

export const table = (all: ReadonlyArray<Row>): string =>
  [
    "| path | status | created | last log | bullets | in | out | KB |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...all.map((row) =>
      `| ${
        [
          row.path,
          row.status ?? "",
          row.created ?? "",
          row.lastLog ?? "",
          String(row.bullets),
          String(row.inbound),
          String(row.outbound),
          String(row.kilobytes)
        ].join(" | ")
      } |`
    )
  ].join("\n")
