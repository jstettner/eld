import { describe, expect, it } from "@effect/vitest"
import { Option } from "effect"
import { Settings } from "eld"
import { Directory } from "eld/Paths"
import * as Guard from "../src/Guard.ts"

const home = Directory.make("/Users/eld")

const tonight = Directory.make("/Users/eld/.eld/dream/2026-11-26-080000")

const skill = Directory.make("/opt/eld/packages/ontology/skills/ontology-dream")

const ask = (
  tool: string,
  path: string | undefined,
  cwd: Directory,
  started: boolean,
  readable: ReadonlyArray<Directory> = []
) =>
  Guard.verdict(
    Settings.ToolName.make(tool),
    Option.fromNullishOr(path),
    cwd,
    started ? Option.some(tonight) : Option.none(),
    readable
  )._tag

describe("Guard.verdict", () => {
  it("refuses file tools until the dream has started", () => {
    expect(ask("read", "/Users/eld/ontology/people/Ben Hollis.md", home, false)).toBe("Refused")
  })

  it("allows file tools inside tonight's folder", () => {
    expect(ask("edit", `${tonight}/vault/people/Ben Hollis.md`, home, true)).toBe("Allowed")
    expect(ask("write", `${tonight}/report.md`, home, true)).toBe("Allowed")
  })

  it("refuses the live vault and anything else outside tonight's folder", () => {
    expect(ask("edit", "/Users/eld/ontology/people/Ben Hollis.md", home, true)).toBe("Refused")
    expect(ask("write", `${tonight}/../other/x.md`, home, true)).toBe("Refused")
    expect(ask("read", `${tonight}-sibling/x.md`, home, true)).toBe("Refused")
  })

  it("resolves a missing or relative path against the working directory", () => {
    expect(ask("grep", undefined, home, true)).toBe("Refused")
    expect(ask("ls", "vault", tonight, true)).toBe("Allowed")
  })

  it("always refuses the shell", () => {
    expect(ask("bash", undefined, tonight, true)).toBe("Refused")
  })

  it("leaves other tools alone", () => {
    expect(ask("dream_finish", undefined, home, false)).toBe("Allowed")
  })

  it("lets the dream read its skills, before and after it starts", () => {
    expect(ask("read", `${skill}/SKILL.md`, home, false, [skill])).toBe("Allowed")
    expect(ask("grep", skill, home, true, [skill])).toBe("Allowed")
  })

  it("never lets the dream change its skills", () => {
    expect(ask("edit", `${skill}/SKILL.md`, home, true, [skill])).toBe("Refused")
    expect(ask("write", `${skill}/extra.md`, home, true, [skill])).toBe("Refused")
    expect(ask("dream_delete", `${skill}/SKILL.md`, home, true, [skill])).toBe("Refused")
  })

  it("guards dream_delete to tonight's folder after dream_start", () => {
    expect(ask("dream_delete", `${tonight}/vault/archive/tasks/2026/Old.md`, home, false)).toBe("Refused")
    expect(ask("dream_delete", "/Users/eld/ontology/archive/tasks/2026/Old.md", home, true)).toBe("Refused")
    expect(ask("dream_delete", `${tonight}/vault/archive/tasks/2026/Old.md`, home, true)).toBe("Allowed")
  })
})
