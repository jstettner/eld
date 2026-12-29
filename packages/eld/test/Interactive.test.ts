import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"
import { Settings } from "eld"
import * as Interactive from "eld/Interactive"
import { Directory } from "eld/Paths"
import { execFile } from "node:child_process"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

const piBin = fileURLToPath(new URL("../src/pi-bin.ts", import.meta.url))

describe("Interactive.shouldBypass", () => {
  it("bypasses eld.json for pi subcommands and probe/export flags", () => {
    for (
      const args of [
        ["auth", "check"],
        ["mcp", "list"],
        ["install", "some-pkg"],
        ["remove", "some-pkg"],
        ["uninstall", "some-pkg"],
        ["update"],
        ["list"],
        ["config"],
        ["--version"],
        ["-v"],
        ["--help"],
        ["-h"],
        ["--list-models"],
        ["--list-models", "anthropic"],
        ["--export", "/tmp/session.jsonl"]
      ]
    ) {
      expect(Interactive.shouldBypass(args)).toBe(true)
    }
  })

  it("treats session invocations and post-terminator messages as sessions", () => {
    for (
      const args of [
        [],
        ["--mode", "rpc"],
        ["--mode", "rpc", "--session", "/tmp/thread.jsonl"],
        ["hello"],
        ["--", "--version"]
      ]
    ) {
      expect(Interactive.shouldBypass(args)).toBe(false)
    }
  })
})

describe("Interactive.args", () => {
  it("opens pi with only the main session's extensions and skills, in a new conversation", () => {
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
      "/eld/sessions/main"
    ])
  })

  it("passes the session's model, thinking and tools to pi and appends caller args last", () => {
    const session = Schema.decodeSync(Settings.Resolved)({
      extensions: [],
      skills: [],
      model: "openai-codex/gpt-6.2-astra",
      thinking: "high",
      tools: ["read", "grep"]
    })

    expect(
      Interactive.args(
        session,
        "/eld/sessions/main",
        Directory.make("/eld/themes"),
        Directory.make("/eld/skills/eld"),
        ["--mode", "rpc", "--session", "/host/thread.jsonl", "--model", "openai/gpt-5.4"]
      )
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
      "--mode",
      "rpc",
      "--session",
      "/host/thread.jsonl",
      "--model",
      "openai/gpt-5.4"
    ])
  })
})

describe("eld-pi binary", () => {
  it("prints pi's version without requiring eld.json", async () => {
    const { stdout } = await execFileAsync(process.execPath, [piBin, "--version"], {
      env: { ...process.env, ELD_HOME: "/nonexistent/eld-home-for-test" }
    })

    expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+/)
  })

  it("rejects an invalid ELD_SESSION on stderr without polluting stdout", async () => {
    const failure = await execFileAsync(process.execPath, [piBin, "--mode", "rpc"], {
      env: { ...process.env, ELD_SESSION: "Bad Session" }
    }).then(
      () => undefined,
      (error: { readonly stdout?: string; readonly stderr?: string; readonly code?: number }) => error
    )

    expect(failure).toBeDefined()
    expect(failure?.code).not.toBe(0)
    expect(failure?.stdout ?? "").toBe("")
    expect(failure?.stderr ?? "").toContain("ELD_SESSION")
  })
})
