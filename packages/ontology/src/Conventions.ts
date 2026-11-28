import { Array, Option, Record, Schema } from "effect"
import type { Directory } from "eld/Paths"
import { isAbsolute, relative } from "node:path"
import * as Overview from "./Overview.ts"
import * as Reminder from "./Reminder.ts"
import * as Stamp from "./Stamp.ts"

export const VaultPath = Schema.String.pipe(Schema.brand("VaultPath"))

export type VaultPath = typeof VaultPath.Type

export const within = (vault: Directory, target: string): Option.Option<VaultPath> => {
  const step = relative(vault, target)

  return step.startsWith("..") || isAbsolute(step) ? Option.none() : Option.some(VaultPath.make(step))
}

const Key = Schema.String.pipe(Schema.brand("FrontmatterKey"))

const Value = Schema.String.pipe(Schema.brand("FieldValue"))

export const Tag = Schema.String.pipe(Schema.brand("TagName"))

export type Tag = typeof Tag.Type

const Title = Schema.String.pipe(Schema.brand("NoteTitle"))

const LINKS = /^(?:\s*\[\[[^\]\n]+\]\]\s*,?)*\s*$/

const DAY = /^\d{4}-\d{2}-\d{2}$/

const FIELDS = {
  Tags: (value: string) => LINKS.test(value),
  Attendees: (value: string) => LINKS.test(value),
  Status: (value: string) => /^(?:open|done|waiting on \S.*)$/.test(value),
  Due: (value: string) => value === "" || DAY.test(value) || Reminder.isTimestamp(value),
  Remind: (value: string) => value === "" || Reminder.isTimestamp(value)
}

const Field = Schema.Literals(Record.keys(FIELDS))

type Field = typeof Field.Type

const isField = Schema.is(Field)

const KEYS = ["created", "aliases"]

export const Problem = Schema.TaggedUnion({
  NotNote: {},
  NoFrontmatter: {},
  Keys: { extra: Schema.Array(Key), missing: Schema.Array(Key) },
  Created: { value: Value },
  Misplaced: { field: Field, where: Schema.Literals(["frontmatter", "body"]) },
  Malformed: { field: Field, value: Value },
  Untitled: { title: Title },
  Unstubbed: { tag: Tag }
}).annotate({ identifier: "ConventionProblem" })

export type Problem = typeof Problem.Type

export const describe = (problem: Problem): string =>
  Problem.match(problem, {
    NotNote: () => "Only .md notes belong in the vault; this file has another name. Delete it or give it the .md name.",
    NoFrontmatter: () => "The note must open with frontmatter: a --- line, created:, aliases:, and a closing --- line.",
    Keys: ({ extra, missing }) =>
      [
        ...(extra.length > 0 ? [`take ${extra.join(", ")} out of the frontmatter`] : []),
        ...(missing.length > 0 ? [`add ${missing.join(", ")} to it`] : [])
      ].join(" and ").replace(/^./, (first) => first.toUpperCase())
      + ". Frontmatter is exactly created and aliases.",
    Created: ({ value }) => `created: is "${value}"; write the date and time now as YYYY-MM-DD HH:MM.`,
    Misplaced: ({ field, where }) =>
      where === "frontmatter"
        ? `${field}: belongs on its own line after the frontmatter's closing ---, not inside it.`
        : `${field}: belongs above the # title, on its line after the frontmatter, not in the body. Move it there.`,
    Malformed: ({ field, value }) =>
      `${field}: is "${value}". ${
        {
          Tags: "Write it as [[links]] separated by spaces, such as Tags: [[shopping]] [[family]].",
          Attendees: "Write it as [[links]] to people notes, separated by spaces.",
          Status: "Use open, done, or waiting on <who>.",
          Due: "Use YYYY-MM-DD, or a time with its offset such as 2026-11-27T09:00:00-05:00.",
          Remind: "Use a time with its offset, such as 2026-11-27T09:00:00-05:00, or leave it empty."
        }[field]
      }`,
    Untitled: ({ title }) => `After the field lines, the note needs the heading "# ${title}", matching its file name.`,
    Unstubbed: ({ tag }) =>
      `[[${tag}]] has no tag note. Reuse an existing tag from tags/ if one means the same, or create tags/${tag}.md from templates/Tag.md.`
  })

const titleOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "")

const linksIn = (value: string): ReadonlyArray<string> =>
  [...value.matchAll(/\[\[([^\]|#\n]+)/g)].flatMap((match) => Option.toArray(Option.fromNullishOr(match[1]?.trim())))

const fieldOf = (line: string): Option.Option<{ readonly field: Field; readonly value: string }> =>
  Option.fromNullishOr(/^(\w+):[ \t]*(.*?)[ \t]*$/.exec(line)).pipe(
    Option.flatMap(([, name, value]) =>
      isField(name) ? Option.some({ field: name, value: value ?? "" }) : Option.none()
    )
  )

const frontmatterProblems = (lines: ReadonlyArray<string>): ReadonlyArray<Problem> => {
  const keys = lines.flatMap((line) => Option.toArray(Option.fromNullishOr(/^([\w-]+):/.exec(line)?.[1])))
  const misplaced = keys.filter(isField)
  const extra = keys.filter((key) => !isField(key) && !KEYS.includes(key))
  const missing = KEYS.filter((key) => !keys.includes(key))

  const created = Option.fromNullishOr(
    lines.map((line) => /^created:[ \t]*(.*?)[ \t]*$/.exec(line)?.[1]).find(
      (value) => value !== undefined
    )
  ).pipe(Option.filter((value) => !Schema.is(Stamp.Stamp)(value)))

  return [
    ...misplaced.map((field) => Problem.cases.Misplaced.make({ field, where: "frontmatter" })),
    ...(extra.length > 0 || missing.length > 0
      ? [
        Problem.cases.Keys.make({
          extra: extra.map((key) => Key.make(key)),
          missing: missing.map((key) => Key.make(key))
        })
      ]
      : []),
    ...Option.toArray(Option.map(created, (value) => Problem.cases.Created.make({ value: Value.make(value) })))
  ]
}

export const reportOpening = "The file was saved, but it doesn't follow the vault's note shape."

export interface Found {
  readonly note: VaultPath
  readonly problems: ReadonlyArray<Problem>
}

export const report = (found: ReadonlyArray<Found>): string =>
  [
    `${reportOpening} Fix it now with edit:`,
    ...found.flatMap(({ note, problems }) => problems.map((problem) => `- ${note}: ${describe(problem)}`))
  ].join("\n")

export const problems = (
  path: VaultPath,
  text: typeof Overview.NoteText.Type,
  stubs: ReadonlySet<Tag>
): ReadonlyArray<Problem> => {
  if (path.startsWith("templates/") || path.split("/").some((part) => part.startsWith("."))) return []

  if (!Schema.is(Overview.NotePath)(path)) return [Problem.cases.NotNote.make({})]

  const frontmatter = /^---\n([\s\S]*?)\n?---[ \t]*(?:\n|$)/.exec(text)

  if (frontmatter === null) return [Problem.cases.NoFrontmatter.make({})]

  const rest = text.slice(frontmatter[0].length).split("\n")
  const heading = rest.findIndex((line) => line.startsWith("# "))
  const header = heading === -1 ? rest : rest.slice(0, heading)
  const body = heading === -1 ? [] : rest.slice(heading + 1)
  const fields = header.flatMap((line) => Option.toArray(fieldOf(line)))
  const title = titleOf(path)

  const tags = fields.filter(({ field }) => field === "Tags").flatMap(({ value }) => linksIn(value))

  return [
    ...frontmatterProblems((frontmatter[1] ?? "").split("\n")),
    ...fields.filter(({ field, value }) => !FIELDS[field](value)).map(({ field, value }) =>
      Problem.cases.Malformed.make({ field, value: Value.make(value) })
    ),
    ...(heading === -1 || rest[heading] !== `# ${title}`
      ? [Problem.cases.Untitled.make({ title: Title.make(title) })]
      : []),
    ...Array.dedupe(
      body.flatMap((line) => Option.toArray(fieldOf(line))).map(({ field }) => field)
    ).map((field) => Problem.cases.Misplaced.make({ field, where: "body" })),
    ...Array.dedupe(tags).filter((tag) => !stubs.has(Tag.make(tag.toLowerCase()))).map((tag) =>
      Problem.cases.Unstubbed.make({ tag: Tag.make(tag) })
    )
  ]
}
