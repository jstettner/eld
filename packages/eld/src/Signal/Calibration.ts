import { Array, type DateTime, Option, Schema } from "effect"
import { join, relative } from "node:path"
import * as Decision from "../Decision/Decision.ts"
import * as Job from "../Job/Job.ts"
import type * as Declaration from "../Package/Declaration.ts"
import { type Directory, File } from "../Paths.ts"
import * as Skill from "../Skill.ts"
import * as Time from "../Time.ts"
import * as Kind from "./Kind.ts"
import type * as Signal from "./Signal.ts"

export const Written = Schema.Boolean.pipe(Schema.brand("CalibrationWritten"))

export type Written = typeof Written.Type

export const Chars = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand("CalibrationChars"))

export const NoteText = Schema.String.pipe(Schema.brand("CalibrationText"))

export type NoteText = typeof NoteText.Type

export const Notice = Schema.NonEmptyString.pipe(Schema.brand("CalibrationNotice"))

export type Notice = typeof Notice.Type

export const LIMIT = Chars.make(4000)

export const audit = (file: File, text: NoteText, directory: Directory): Option.Option<Notice> => {
  const chars = text.length

  if (chars <= LIMIT) return Option.none()

  const examples = (text.match(/^## /gm) ?? []).length
  const name = relative(directory, file)

  return Option.some(
    Notice.make(
      `${name} is ${chars}/${LIMIT} chars (${examples} examples). Merge overlapping examples, drop ones already covered by tools or skills, or move entity-specific preferences to notes to keep calibration concise.`
    )
  )
}

const Note = Schema.Struct({
  file: File,
  written: Written,
  chars: Schema.optional(Chars)
}).annotate({ identifier: "CalibrationNote" })

type Note = typeof Note.Type

export const Entry = Schema.Struct({
  kind: Kind.Kind,
  guide: Schema.optional(File),
  notes: Note
}).annotate({ identifier: "CalibrationEntry" })

export type Entry = typeof Entry.Type

export const Calibration = Schema.Struct({ general: Note, kinds: Schema.Array(Entry) }).annotate({
  identifier: "Calibration"
})

export type Calibration = typeof Calibration.Type

export const general = (directory: Directory): File => File.make(join(directory, "general.md"))

export const notesOf = (directory: Directory, kind: Kind.Kind): File => File.make(join(directory, `${kind}.md`))

export const guideOf = (guides: ReadonlyArray<Declaration.Guide>, kind: Kind.Kind): Option.Option<File> =>
  Option.map(Array.findFirst(guides, (guide) => guide.kind === kind), (guide) => guide.file)

export const kinds = (signals: ReadonlyArray<Signal.Signal>): ReadonlyArray<Kind.Kind> =>
  Array.dedupe(signals.map((signal) => signal.kind))

const standing = (
  decisions: ReadonlyArray<Decision.Entry>,
  subject: Signal.Subject,
  zone: DateTime.TimeZone
): string =>
  Option.match(Decision.latest(decisions, subject), {
    onNone: () => `about ${subject} (no decision yet)`,
    onSome: (decided) => `about ${subject} (last decision: ${Decision.describe(decided, zone)})`
  })

const woke = (decisions: ReadonlyArray<Decision.Entry>, zone: DateTime.TimeZone) => (signal: Signal.Signal): string =>
  [
    `- ${signal.kind}`,
    `at ${Time.format(signal.at, zone)}`,
    ...(signal.data === undefined ? [] : [JSON.stringify(signal.data)]),
    ...(signal.subject === undefined ? [] : [standing(decisions, signal.subject, zone)])
  ].join(", ")

const note = ({ file, written, chars }: Note): string => {
  if (!written) return `${file} (not written yet)`

  if (chars !== undefined && chars > LIMIT) {
    return `${file} (${chars.toLocaleString("en-US")}/${LIMIT.toLocaleString("en-US")} chars — merge/trim when editing)`
  }

  return file
}

const entry = ({ kind, guide, notes }: Entry): string =>
  [
    `- ${kind}:`,
    ...(guide === undefined ? [] : [`guide ${guide};`]),
    `the person's notes ${note(notes)}`
  ].join(" ")

export const prompt = (
  base: Job.Prompt,
  signals: ReadonlyArray<Signal.Signal>,
  calibration: Calibration,
  decisions: ReadonlyArray<Decision.Entry>,
  zone: DateTime.TimeZone
): Job.Prompt =>
  signals.length === 0 ? base : Job.Prompt.make(
    [
      base,
      "## What woke you",
      signals.map(woke(decisions, zone)).join("\n"),
      ...(signals.some((signal) => signal.subject !== undefined)
        ? [
          "A signal about a subject shows the last decision about it. Record what you decide about each subject with the decide tool."
        ]
        : []),
      "## Calibration",
      `Read these before you decide, where they exist. Each guide says what its signal means; the person's notes say what they want done with it, learned from their feedback.`,
      [
        `- How to decide, for every kind: the eld skill's proactive reference ${Skill.proactive}`,
        `- Every kind: the person's notes ${note(calibration.general)}`,
        ...calibration.kinds.map(entry)
      ].join("\n")
    ].join("\n\n")
  )
