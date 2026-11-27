import { describe, expect, it } from "@effect/vitest"
import { Option } from "effect"
import * as Reading from "eld/Environment/Reading"

describe("Reading.skillThroughShell", () => {
  it.each([
    "cat /opt/eld/packages/ontology/skills/ontology/SKILL.md",
    "head -100 ~/skills/mail/SKILL.md",
    "sed -n '1,80p' skills/calendar/SKILL.md",
    "cat a.md SKILL.md | wc -l"
  ])("refuses reading a skill through the shell: %s", (command) => {
    expect(Option.isSome(Reading.skillThroughShell(command))).toBe(true)
  })

  it.each([
    "rg -l SKILL.md /opt/eld/packages",
    "ls skills/ontology",
    "cat ~/ontology/people/Ben\\ Hollis.md",
    "eld check"
  ])("allows other commands: %s", (command) => {
    expect(Reading.skillThroughShell(command)).toEqual(Option.none())
  })
})
