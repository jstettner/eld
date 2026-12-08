import { Option, Schema } from "effect"
import { Time } from "eld"
import type * as Note from "./Note.ts"
import * as Stamp from "./Stamp.ts"

export const Footer = Schema.NonEmptyString.pipe(Schema.brand("GraphFooter"))

export type Footer = typeof Footer.Type

export const TagHealth = Schema.NonEmptyString.pipe(Schema.brand("GraphTagHealth"))

export type TagHealth = typeof TagHealth.Type

const STALE_SINGLETON = Time.Minutes.make(30 * 24 * 60)

const MAX_BACKLINKS = 12

const MAX_ARCHIVED_BACKLINKS = 5

const MAX_TAG_CLUSTER = 15

const MAX_SHARED_TAGS = 3

const MAX_TAG_NEIGHBORS = 8

const MAX_TAG_STUB_MEMBERS = 15

const META_TAGS = new Set(["collection"])

const FRONTMATTER = /^---\n[\s\S]*?\n---\n?/

const stripCode = (value: string): string => value.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]+`/g, "")

const titleOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "").toLowerCase()

const isHidden = (path: string): boolean => path.split("/").some((part) => part.startsWith("."))

const isLive = (path: string): boolean =>
  !isHidden(path) && !path.startsWith("archive/") && !path.startsWith("templates/") && !path.startsWith("tags/")

const isTagStub = (path: string): boolean => !isHidden(path) && path.startsWith("tags/") && !path.slice(5).includes("/")

const headerOf = (text: string): string => {
  const withoutFrontmatter = text.replace(FRONTMATTER, "")
  const heading = withoutFrontmatter.search(/^# /m)

  return heading < 0 ? withoutFrontmatter : withoutFrontmatter.slice(0, heading)
}

const aliasesOf = (text: string): ReadonlyArray<string> => {
  const frontmatter = /^---\n([\s\S]*?)\n---/.exec(text)

  if (frontmatter === null) return []

  const body = frontmatter[1] ?? ""
  const inline = /^aliases:[ \t]*\[(.*)\][ \t]*$/m.exec(body)

  if (inline !== null) {
    return (inline[1] ?? "")
      .split(",")
      .map((item) => item.trim().replace(/^["']|["']$/g, "").toLowerCase())
      .filter((item) => item !== "")
  }

  const block = /^aliases:[ \t]*\n((?:[ \t]+-[ \t]+.+\n?)+)/m.exec(body)

  if (block === null) return []

  return (block[1] ?? "")
    .split("\n")
    .flatMap((line) => {
      const match = /^[ \t]+-[ \t]+(.+)$/.exec(line)

      if (match === null) return []

      const value = (match[1] ?? "").trim().replace(/^["']|["']$/g, "").toLowerCase()

      return value === "" ? [] : [value]
    })
}

const tagsOf = (text: string): ReadonlyArray<string> => {
  const line = /^Tags:(.*)$/m.exec(headerOf(text))

  if (line === null) return []

  const seen = new Set<string>()
  const result: Array<string> = []

  for (const match of (line[1] ?? "").matchAll(/\[\[([^\]|#\n]+?)(?:\\?\|[^\]\n]*|#[^\]\n]*)?\]\]/g)) {
    const tag = (match[1] ?? "").trim().toLowerCase()

    if (tag !== "" && !seen.has(tag)) {
      seen.add(tag)
      result.push(tag)
    }
  }

  return result
}

const bodyLinksOf = (text: string): ReadonlySet<string> => {
  const withoutTags = stripCode(text).replace(/^Tags:.*$/m, "")
  const links = new Set<string>()

  for (const match of withoutTags.matchAll(/\[\[([^\]|#\n]+?)(?:\\?\|[^\]\n]*|#[^\]\n]*)?\]\]/g)) {
    const target = (match[1] ?? "").trim().toLowerCase()

    if (target !== "") links.add(target)
  }

  return links
}

const formatList = (paths: ReadonlyArray<string>, limit: number): string => {
  const shown = paths.slice(0, limit)
  const rest = paths.length - shown.length

  return rest > 0 ? `${shown.join(", ")} (+${rest} more)` : shown.join(", ")
}

export const footer = (
  notes: ReadonlyArray<Note.Note>,
  target: Note.Path
): Option.Option<Footer> => {
  if (target.startsWith("templates/")) return Option.none()

  const tagMembers = new Map<string, Array<Note.Path>>()

  for (const note of notes) {
    if (!isLive(note.path)) continue

    for (const tag of tagsOf(note.text)) {
      const list = tagMembers.get(tag)

      if (list === undefined) {
        tagMembers.set(tag, [note.path])
      } else {
        list.push(note.path)
      }
    }
  }

  if (isTagStub(target)) {
    const tag = titleOf(target)
    const members = (tagMembers.get(tag) ?? []).toSorted()

    if (members.length === 0) return Option.none()

    return Option.some(
      Footer.make(`[Graph]\nTag [[${tag}]] (${members.length} live): ${formatList(members, MAX_TAG_STUB_MEMBERS)}`)
    )
  }

  const current = notes.find((note) => note.path === target)

  if (current === undefined) return Option.none()

  const names = new Set([titleOf(target), ...aliasesOf(current.text)])
  const liveBacklinks: Array<string> = []
  const archivedBacklinks: Array<string> = []

  for (const note of notes) {
    if (
      note.path === target
      || isHidden(note.path)
      || note.path.startsWith("templates/")
      || note.path.startsWith("tags/")
    ) continue

    const links = bodyLinksOf(note.text)

    if (![...names].some((name) => links.has(name))) continue

    if (note.path.startsWith("archive/")) {
      archivedBacklinks.push(note.path)
    } else {
      liveBacklinks.push(note.path)
    }
  }

  liveBacklinks.sort()
  archivedBacklinks.sort()

  const lines: Array<string> = []

  if (liveBacklinks.length > 0) {
    lines.push(`Backlinks (${liveBacklinks.length}): ${formatList(liveBacklinks, MAX_BACKLINKS)}`)
  } else if (archivedBacklinks.length > 0) {
    lines.push(
      `Archived backlinks (${archivedBacklinks.length}): ${formatList(archivedBacklinks, MAX_ARCHIVED_BACKLINKS)}`
    )
  }

  const shared = tagsOf(current.text)
    .filter((tag) => !META_TAGS.has(tag))
    .flatMap((tag) => {
      const all = tagMembers.get(tag) ?? []
      const others = all.filter((path) => path !== target).toSorted()

      return others.length > 0 && all.length <= MAX_TAG_CLUSTER
        ? [{ tag, total: all.length, others }]
        : []
    })
    .toSorted((left, right) => left.total - right.total || left.tag.localeCompare(right.tag))
    .slice(0, MAX_SHARED_TAGS)

  for (const { tag, total, others } of shared) {
    lines.push(`Shared [[${tag}]] (${total} live): ${formatList(others, MAX_TAG_NEIGHBORS)}`)
  }

  return lines.length === 0 ? Option.none() : Option.some(Footer.make(`[Graph]\n${lines.join("\n")}`))
}

export const tagHealth = (
  notes: ReadonlyArray<Note.Note>,
  now: Time.EpochMillis
): Option.Option<TagHealth> => {
  const counts = new Map<string, number>()

  for (const note of notes) {
    if (!isLive(note.path)) continue

    for (const tag of tagsOf(note.text)) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
  }

  const broad: Array<{ readonly tag: string; readonly count: number }> = []
  const stale: Array<{ readonly tag: string; readonly count: number }> = []

  for (const note of notes) {
    if (!isTagStub(note.path)) continue

    const tag = titleOf(note.path)

    if (META_TAGS.has(tag)) continue

    const count = counts.get(tag) ?? 0

    if (count > MAX_TAG_CLUSTER) {
      broad.push({ tag, count })
      continue
    }

    if (count <= 1) {
      const born = Stamp.createdAt(note.text)

      if (Option.exists(born, (at) => now - at >= STALE_SINGLETON * 60_000)) {
        stale.push({ tag, count })
      }
    }
  }

  broad.sort((left, right) => right.count - left.count || left.tag.localeCompare(right.tag))
  stale.sort((left, right) => left.count - right.count || left.tag.localeCompare(right.tag))

  const lines: Array<string> = []

  if (broad.length > 0) {
    lines.push(
      `Over-broad (>${MAX_TAG_CLUSTER} live, consider splitting): ${
        broad.map(({ tag, count }) => `[[${tag}]] (${count})`).join(", ")
      }`
    )
  }

  if (stale.length > 0) {
    lines.push(
      `Stale singletons/empty (<=1 live for 30+ days, consider merging or retiring): ${
        stale.map(({ tag, count }) => `[[${tag}]] (${count})`).join(", ")
      }`
    )
  }

  return lines.length === 0 ? Option.none() : Option.some(TagHealth.make(`## Tag health\n\n${lines.join("\n")}`))
}
