import { describe, expect, it } from "@effect/vitest"
import * as Interactive from "eld/Interactive"

describe("Interactive.args", () => {
  it("opens pi with only the main session's extensions and skills, continuing its latest conversation", () => {
    expect(
      Interactive.args(
        { extensions: ["/eld/extensions/memory.ts"], skills: ["/eld/skills/ontology", "/eld/skills/dream"] },
        "/eld/sessions/main"
      )
    ).toEqual([
      "--no-extensions",
      "--extension",
      "/eld/extensions/memory.ts",
      "--no-skills",
      "--skill",
      "/eld/skills/ontology",
      "--skill",
      "/eld/skills/dream",
      "--session-dir",
      "/eld/sessions/main",
      "--continue"
    ])
  })
})
