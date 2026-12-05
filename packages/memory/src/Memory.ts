import { Array, Record, Result, Schema } from "effect"

const personal = {
  memory: { file: "MEMORY.md", limit: 2200, title: "MEMORY (your personal notes)" },
  user: { file: "USER.md", limit: 1375, title: "USER PROFILE (who the user is)" }
}

const stores = {
  ...personal,
  group: { file: "MEMORY.md", limit: 2200, title: "GROUP MEMORY (this chat's notes)" }
}

export const PersonalTarget = Schema.Literals(Record.keys(personal))

export type PersonalTarget = typeof PersonalTarget.Type

export const Target = Schema.Literals(Record.keys(stores))

export type Target = typeof Target.Type

export const file = (target: Target): string => stores[target].file

export const Entry = Schema.NonEmptyString.pipe(Schema.brand("MemoryEntry"))

export type Entry = typeof Entry.Type

export const Chars = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand("Chars"))

export type Chars = typeof Chars.Type

export const limit = (target: Target): Chars => Chars.make(stores[target].limit)

export const Excerpt = Schema.NonEmptyString.pipe(Schema.brand("MemoryExcerpt"))

export type Excerpt = typeof Excerpt.Type

export const Replacement = Schema.String.pipe(Schema.brand("MemoryReplacement"))

export const Operation = Schema.TaggedUnion({
  Add: { content: Entry },
  Patch: { text: Excerpt, content: Replacement },
  Remove: { text: Excerpt }
})

export type Operation = typeof Operation.Type

const DELIMITER = "\n§\n"

export const parse = (text: string): ReadonlyArray<Entry> =>
  text.split(DELIMITER).flatMap((each) => {
    const trimmed = each.trim()

    return trimmed === "" ? [] : [Entry.make(trimmed)]
  })

export const render = (entries: ReadonlyArray<Entry>): string => entries.join(DELIMITER)

export const used = (entries: ReadonlyArray<Entry>): Chars => Chars.make(render(entries).length)

const SECRETS: ReadonlyArray<RegExp> = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:sk|rk|pk)-[A-Za-z0-9_-]{20,}/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAIza[0-9A-Za-z_-]{35}\b/
]

class OverBudget extends Schema.TaggedError<OverBudget>()("OverBudget", { used: Chars, limit: Chars }) {
  override get message(): string {
    return `this would use ${this.used}/${this.limit} chars. Remove or shorten entries in the same call to make room.`
  }
}

class NoMatch extends Schema.TaggedError<NoMatch>()("NoMatch", { text: Excerpt }) {
  override get message(): string {
    return `no entry contains ${JSON.stringify(this.text)}`
  }
}

class Ambiguous extends Schema.TaggedError<Ambiguous>()("Ambiguous", { text: Excerpt }) {
  override get message(): string {
    return `${JSON.stringify(this.text)} matches more than once; give a longer, unique part of the entry`
  }
}

class Refused extends Schema.TaggedError<Refused>()("Refused", {}) {
  override get message(): string {
    return "it looks like it holds a secret (a key or token), which never goes in memory"
  }
}

export class MemoryError extends Schema.TaggedError<MemoryError>()("MemoryError", {
  target: Target,
  reason: Schema.Union([OverBudget, NoMatch, Ambiguous, Refused])
}) {
  override get message(): string {
    return `${file(this.target)} wasn't changed: ${this.reason.message}`
  }
}

type Reason = MemoryError["reason"]

const checked = (entry: Entry): Result.Result<Entry, Reason> =>
  SECRETS.some((pattern) => pattern.test(entry)) ? Result.fail(new Refused({})) : Result.succeed(entry)

const holding = (entries: ReadonlyArray<Entry>, text: Excerpt): Result.Result<number, Reason> => {
  const matches = Array.filterMap(
    entries,
    (entry, index) => (entry.includes(text) ? Result.succeed(index) : Result.failVoid)
  )

  if (matches.length === 0) return Result.fail(new NoMatch({ text }))

  const [index] = matches

  return matches.length > 1 || index === undefined ? Result.fail(new Ambiguous({ text })) : Result.succeed(index)
}

const step = (entries: ReadonlyArray<Entry>, operation: Operation): Result.Result<ReadonlyArray<Entry>, Reason> =>
  Operation.match(operation, {
    Add: ({ content }) =>
      Result.map(checked(content), (entry) => (entries.includes(entry) ? entries : [...entries, entry])),
    Patch: ({ text, content }) =>
      Result.flatMap(holding(entries, text), (index) => {
        const entry = entries[index] ?? ""

        if (entry.split(text).length !== 2) return Result.fail(new Ambiguous({ text }))

        const patched = entry.replace(text, content).trim()

        return patched === ""
          ? Result.succeed(entries.toSpliced(index, 1))
          : Result.map(checked(Entry.make(patched)), (next) => entries.with(index, next))
      }),
    Remove: ({ text }) => Result.map(holding(entries, text), (index) => entries.toSpliced(index, 1))
  })

export const apply = (
  target: Target,
  entries: ReadonlyArray<Entry>,
  operations: ReadonlyArray<Operation>
): Result.Result<ReadonlyArray<Entry>, MemoryError> => {
  const result = operations.reduce<Result.Result<ReadonlyArray<Entry>, Reason>>(
    (current, operation) => Result.flatMap(current, (each) => step(each, operation)),
    Result.succeed(entries)
  )

  const within = Result.flatMap(result, (next) =>
    used(next) > limit(target)
      ? Result.fail(new OverBudget({ used: used(next), limit: limit(target) }))
      : Result.succeed(next))

  return Result.mapError(within, (reason) => new MemoryError({ target, reason }))
}

const block = (target: Target, entries: ReadonlyArray<Entry>): ReadonlyArray<string> =>
  entries.length === 0
    ? []
    : [`${stores[target].title} [${used(entries)}/${limit(target)} chars]\n${render(entries)}`]

export const section = (memory: ReadonlyArray<Entry>, user: ReadonlyArray<Entry>): string =>
  [...block("user", user), ...block("memory", memory)].join("\n\n")

const OWNER_HEADER =
  "OWNER CONTEXT (read-only here; this is the owner's profile and personal notes — save facts about this chat to group memory)"

export const groupSection = (
  group: ReadonlyArray<Entry>,
  memory: ReadonlyArray<Entry>,
  user: ReadonlyArray<Entry>
): string => {
  const owner = section(memory, user)

  return [
    ...(owner === "" ? [] : [`${OWNER_HEADER}\n\n${owner}`]),
    ...block("group", group)
  ].join("\n\n")
}
