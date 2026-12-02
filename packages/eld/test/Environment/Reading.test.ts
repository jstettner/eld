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
    expect(Option.isSome(Reading.skillThroughShell(Reading.ShellCommand.make(command)))).toBe(true)
  })

  it.each([
    "rg -l SKILL.md /opt/eld/packages",
    "ls skills/ontology",
    "cat ~/ontology/people/Ben\\ Hollis.md",
    "eld check"
  ])("allows other commands: %s", (command) => {
    expect(Reading.skillThroughShell(Reading.ShellCommand.make(command))).toEqual(Option.none())
  })
})

describe("Reading.toolThroughShell", () => {
  it.each([
    "held",
    "held | head",
    "held --help",
    "eld held",
    "cd ~ && held",
    "echo hi; decide --subject x",
    "eld decide --subject item:123"
  ])("refuses invoking a pi tool as a shell command: %s", (command) => {
    expect(Option.isSome(Reading.toolThroughShell(Reading.ShellCommand.make(command)))).toBe(true)
  })

  it.each([
    "rg held",
    "rg \"told|held\" decisions.jsonl",
    "rg 'told|held' decisions.jsonl",
    "cat decisions.jsonl",
    "echo held",
    "echo \"a; held\"",
    "ls eld/held",
    "eld/held",
    "eld check",
    "cat foo.txt | grep held",
    "cat <<'EOF' > note.md\nheld items from today\ndecide later\nEOF"
  ])("allows commands that only mention held or decide: %s", (command) => {
    expect(Reading.toolThroughShell(Reading.ShellCommand.make(command))).toEqual(Option.none())
  })
})

describe("Reading.missedSkill", () => {
  const skills: ReadonlyArray<Reading.Known> = [{
    name: Reading.SkillName.make("google"),
    file: Reading.SkillFile.make("/opt/eld/packages/google/skills/google/SKILL.md")
  }]

  it("points a failed read of a skill's file at where that skill is", () => {
    const hint = Reading.missedSkill("/Users/someone/.eld/skills/google/SKILL.md", skills)

    expect(Option.getOrElse(hint, () => "")).toContain("/opt/eld/packages/google/skills/google/SKILL.md")
  })

  it("says nothing for the right path, a skill the session doesn't have, or a file that isn't a skill", () => {
    expect(Reading.missedSkill("/opt/eld/packages/google/skills/google/SKILL.md", skills)).toEqual(Option.none())
    expect(Reading.missedSkill("/Users/someone/.eld/skills/weather/SKILL.md", skills)).toEqual(Option.none())
    expect(Reading.missedSkill("/Users/someone/.eld/skills/google/README.md", skills)).toEqual(Option.none())
  })
})
