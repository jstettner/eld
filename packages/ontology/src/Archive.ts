import { Option, Schema } from "effect"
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

export const GRACE = Time.Minutes.make(24 * 60)

const DONE = /^Status:[ \t]*done[ \t]*$/m

const DIRECT_TASK = /^tasks\/([^/]+\.md)$/

export const destination = (candidate: Candidate, now: Time.EpochMillis): Option.Option<Move> => {
  const match = DIRECT_TASK.exec(candidate.note.path)

  if (match === null) return Option.none()

  if (!DONE.test(candidate.note.text)) return Option.none()

  if (Option.isSome(Reminder.parse(candidate.note))) return Option.none()

  if (now - candidate.modified < GRACE * 60_000) return Option.none()

  const filename = match[1]

  if (filename === undefined) return Option.none()

  const year = new Date(candidate.modified).getFullYear()

  return Option.some({
    from: candidate.note.path,
    to: Note.Path.make(`archive/tasks/${year}/${filename}`)
  })
}

export const plan = (
  candidates: ReadonlyArray<Candidate>,
  existing: ReadonlySet<Note.Path>,
  now: Time.EpochMillis
): ReadonlyArray<Move> =>
  candidates.flatMap((candidate) =>
    Option.toArray(Option.filter(destination(candidate, now), (move) => !existing.has(move.to)))
  )
