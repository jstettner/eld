import { describe, expect, it } from "@effect/vitest"
import { Result } from "effect"
import * as Memory from "../src/Memory.ts"

const entries = (...texts: ReadonlyArray<string>): ReadonlyArray<Memory.Entry> =>
  texts.map((text) => Memory.Entry.make(text))

const add = (content: string) => Memory.Operation.cases.Add.make({ content: Memory.Entry.make(content) })

const patch = (text: string, content: string) =>
  Memory.Operation.cases.Patch.make({ text: Memory.Excerpt.make(text), content: Memory.Replacement.make(content) })

const remove = (text: string) => Memory.Operation.cases.Remove.make({ text: Memory.Excerpt.make(text) })

const reasonOf = (result: Result.Result<ReadonlyArray<Memory.Entry>, Memory.MemoryError>): string =>
  Result.match(result, { onSuccess: () => "applied", onFailure: (error) => error.reason._tag })

describe("Memory", () => {
  it("reads and writes Hermes's § format, so existing files carry over", () => {
    const text = "Jack is CTO.\n§\nBlueBubbles sends may time out; verify before retrying."

    expect(Memory.render(Memory.parse(text))).toBe(text)
    expect(Memory.parse(text)).toHaveLength(2)
  })

  it("ignores blank entries and surrounding whitespace", () => {
    expect(Memory.parse("\n§\n  one  \n§\n\n§\ntwo\n")).toEqual(["one", "two"])
  })

  it("adds, patches and removes entries", () => {
    const result = Memory.apply("memory", entries("uses gpt-6", "old fact"), [
      patch("gpt-6", "gpt-6.2"),
      remove("old fact"),
      add("new fact")
    ])

    expect(Result.getOrThrow(result)).toEqual(["uses gpt-6.2", "new fact"])
  })

  it("doesn't add an entry twice", () => {
    expect(Result.getOrThrow(Memory.apply("memory", entries("a fact"), [add("a fact")]))).toEqual(["a fact"])
  })

  it("removes an entry patched down to nothing", () => {
    expect(Result.getOrThrow(Memory.apply("memory", entries("drop me", "keep"), [patch("drop me", "")]))).toEqual([
      "keep"
    ])
  })

  it("checks the limit on the result, so a call can make room and add in one go", () => {
    const big = "x".repeat(1300)
    const full = entries(big)

    expect(reasonOf(Memory.apply("user", full, [add("y".repeat(100))]))).toBe("OverBudget")
    expect(reasonOf(Memory.apply("user", full, [remove(big.slice(0, 20)), add("y".repeat(100))]))).toBe("applied")
  })

  it("applies nothing when any change fails", () => {
    expect(reasonOf(Memory.apply("memory", entries("a"), [add("b"), remove("missing")]))).toBe("NoMatch")
  })

  it("refuses text that matches more than one entry", () => {
    expect(reasonOf(Memory.apply("memory", entries("same thing one", "same thing two"), [remove("same thing")]))).toBe(
      "Ambiguous"
    )
  })

  it("refuses a patch whose text occurs twice in its entry", () => {
    expect(reasonOf(Memory.apply("memory", entries("ab ab"), [patch("ab", "c")]))).toBe("Ambiguous")
  })

  it.each([
    ["an API key", "key is sk-live1234567890abcdefghij"],
    ["a GitHub token", "token ghp_abcdefghijklmnopqrstuvwxyz0123456789"],
    ["a private key", "-----BEGIN OPENSSH PRIVATE KEY-----"]
  ])("refuses %s", (_, text) => {
    expect(reasonOf(Memory.apply("memory", entries(), [add(text)]))).toBe("Refused")
  })

  it("puts both stores in the prompt, user first, leaving out empty ones", () => {
    const section = Memory.section(entries("a note"), entries("Jack"))

    expect(section.indexOf("Jack")).toBeLessThan(section.indexOf("a note"))
    expect(Memory.section(entries(), entries())).toBe("")
    expect(Memory.section(entries("a note"), entries())).not.toContain("USER")
  })

  it("enforces the budget and secret checks on group memory", () => {
    const big = "x".repeat(2150)
    const full = entries(big)

    expect(reasonOf(Memory.apply("group", full, [add("y".repeat(100))]))).toBe("OverBudget")
    expect(reasonOf(Memory.apply("group", full, [remove(big.slice(0, 20)), add("y".repeat(100))]))).toBe("applied")
    expect(reasonOf(Memory.apply("group", entries(), [add("token ghp_abcdefghijklmnopqrstuvwxyz0123456789")]))).toBe(
      "Refused"
    )
  })

  it("renders group memory after read-only owner context and leaves out empty blocks", () => {
    const combined = Memory.groupSection(entries("weekly standup"), entries("owner note"), entries("Jack"))

    expect(combined.toLowerCase()).toContain("read-only")
    expect(combined.indexOf("Jack")).toBeLessThan(combined.indexOf("owner note"))
    expect(combined.indexOf("owner note")).toBeLessThan(combined.indexOf("weekly standup"))

    expect(Memory.groupSection(entries(), entries(), entries())).toBe("")

    const groupOnly = Memory.groupSection(entries("weekly standup"), entries(), entries())

    expect(groupOnly).toContain("weekly standup")
    expect(groupOnly.toLowerCase()).not.toContain("read-only")

    const ownerOnly = Memory.groupSection(entries(), entries("owner note"), entries("Jack"))

    expect(ownerOnly.toLowerCase()).toContain("read-only")
    expect(ownerOnly).not.toContain("GROUP MEMORY")
  })
})
