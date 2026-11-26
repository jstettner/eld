import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"
import { Settings } from "eld"
import * as Interactive from "eld/Interactive"
import { Directory } from "eld/Paths"

describe("Interactive.args", () => {
  it("opens pi with only the main session's extensions and skills, continuing its latest conversation", () => {
    expect(
      Interactive.args(
        { extensions: ["/eld/extensions/memory.ts"], skills: ["/eld/skills/ontology", "/eld/skills/dream"] },
        "/eld/sessions/main",
        Directory.make("/eld/themes"),
        Directory.make("/eld/skills/eld")
      )
    ).toEqual([
      "--no-extensions",
      "--extension",
      "/eld/extensions/memory.ts",
      "--no-skills",
      "--skill",
      "/eld/skills/eld",
      "--skill",
      "/eld/skills/ontology",
      "--skill",
      "/eld/skills/dream",
      "--theme",
      "/eld/themes",
      "--use-theme",
      "eld-light/eld",
      "--session-dir",
      "/eld/sessions/main",
      "--continue"
    ])
  })

  it("passes the session's model, thinking and tools to pi", () => {
    const session = Schema.decodeSync(Settings.Resolved)({
      extensions: [],
      skills: [],
      model: "openai-codex/gpt-6.2-astra",
      thinking: "high",
      tools: ["read", "grep"]
    })

    expect(
      Interactive.args(session, "/eld/sessions/main", Directory.make("/eld/themes"), Directory.make("/eld/skills/eld"))
    ).toEqual([
      "--no-extensions",
      "--no-skills",
      "--skill",
      "/eld/skills/eld",
      "--model",
      "openai-codex/gpt-6.2-astra",
      "--thinking",
      "high",
      "--tools",
      "read,grep",
      "--theme",
      "/eld/themes",
      "--use-theme",
      "eld-light/eld",
      "--session-dir",
      "/eld/sessions/main",
      "--continue"
    ])
  })
})
