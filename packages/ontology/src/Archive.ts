import { DateTime, Option, Schema } from "effect"
import { Time } from "eld"
import * as Note from "./Note.ts"
import * as Reminder from "./Reminder.ts"

export const Candidate = Schema.Struct({
  note: Note.Note,
  modified: Time.EpochMillis
}).annotate({ identifier: "ArchiveCandidate" })

export type Candidate = typeof Candidate.Type

export const Move = Schema.Struct({
  from: Note.Path,
  to: Note.Path
}).annotate({ identifier: "ArchiveMove" })

export type Move = typeof Move.Type

const GRACE = Time.Minutes.make(24 * 60)

const FRONTMATTER = /^---\n[\s\S]*?\n---\n?/

const DONE = /^Status:[ \t]*done[ \t]*$/m

const DIRECT_TASK = /^tasks\/([^/]+\.md)$/

const headerOf = (text: string): string => {
  const withoutFrontmatter = text.replace(FRONTMATTER, "")
  const heading = withoutFrontmatter.search(/^# /m)

  return heading < 0 ? withoutFrontmatter : withoutFrontmatter.slice(0, heading)
}

const yearOf = (at: Time.EpochMillis, zone: DateTime.TimeZone): Option.Option<string> =>
  Option.map(
    DateTime.make(at),
    (utc) => DateTime.format(DateTime.setZone(utc, zone), { year: "numeric", locale: "en-CA" })
  )

const destination = (
  candidate: Candidate,
  now: Time.EpochMillis,
  zone: DateTime.TimeZone
): Option.Option<Move> => {
  const match = DIRECT_TASK.exec(candidate.note.path)

  if (match === null) return Option.none()

  if (!DONE.test(headerOf(candidate.note.text))) return Option.none()

  if (Option.isSome(Reminder.parse(candidate.note))) return Option.none()

  if (now - candidate.modified < GRACE * 60_000) return Option.none()

  const filename = match[1]
  const year = yearOf(candidate.modified, zone)

  if (filename === undefined || Option.isNone(year)) return Option.none()

  return Option.some({
    from: candidate.note.path,
    to: Note.Path.make(`archive/tasks/${year.value}/${filename}`)
  })
}

export const plan = (
  candidates: ReadonlyArray<Candidate>,
  existing: ReadonlySet<Note.Path>,
  now: Time.EpochMillis,
  zone: DateTime.TimeZone
): ReadonlyArray<Move> =>
  candidates.flatMap((candidate) =>
    Option.toArray(Option.filter(destination(candidate, now, zone), (move) => !existing.has(move.to)))
  )
