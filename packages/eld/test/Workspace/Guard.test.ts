import { DefaultResourceLoader } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Option, Path } from "effect"
import { Settings } from "eld"
import { Directory } from "eld/Paths"
import { extension } from "eld/Workspace/extension"
import * as Guard from "eld/Workspace/Guard"
import { pathToFileURL } from "node:url"

const workspace = Directory.make("/Users/eld/.eld/workspaces/group-1")

const outside = Directory.make("/Users/eld")

const skill = Directory.make("/opt/eld/packages/ontology/skills/ontology")

const ask = (
  tool: string,
  path: string | undefined,
  cwd: Directory,
  readable: ReadonlyArray<Directory> = []
) =>
  Guard.verdict(
    Settings.ToolName.make(tool),
    Option.map(Option.fromNullishOr(path), Guard.TargetPath.make),
    cwd,
    workspace,
    readable
  )._tag

describe("Workspace Guard.normalizePath", () => {
  const home = Directory.make("/Users/eld")

  const norm = (raw: string) => Guard.normalizePath(Guard.TargetPath.make(raw), home)

  it("expands tilde, strips @, normalizes unicode spaces, and decodes file:// URLs", () => {
    expect(norm("~")).toEqual(Option.some("/Users/eld"))
    expect(norm("~/.eld/secrets.json")).toEqual(Option.some("/Users/eld/.eld/secrets.json"))
    expect(norm("@/etc/passwd")).toEqual(Option.some("/etc/passwd"))
    expect(norm("@~/.eld/eld.json")).toEqual(Option.some("/Users/eld/.eld/eld.json"))
    expect(norm("@../secret.txt")).toEqual(Option.some("../secret.txt"))
    expect(norm("file:///etc/passwd")).toEqual(Option.some("/etc/passwd"))
    expect(norm("notes\u202F2026.md")).toEqual(Option.some("notes 2026.md"))
  })

  it("returns none for malformed file:// URLs", () => {
    expect(norm("file://[invalid")).toEqual(Option.none())
  })
})

describe("Workspace Guard.verdict", () => {
  it("always refuses shell tools (bash and powershell), even inside the workspace", () => {
    expect(ask("bash", undefined, workspace)).toBe("Refused")
    expect(ask("bash", workspace, workspace, [skill])).toBe("Refused")
    expect(ask("powershell", undefined, workspace)).toBe("Refused")
    expect(ask("powershell", workspace, workspace, [skill])).toBe("Refused")
  })

  it("allows read, grep, find and ls inside the workspace", () => {
    expect(ask("read", `${workspace}/ontology/notes.md`, workspace)).toBe("Allowed")
    expect(ask("read", `${workspace}/..notes`, workspace)).toBe("Allowed")
    expect(ask("grep", "ontology", workspace)).toBe("Allowed")
    expect(ask("find", undefined, workspace)).toBe("Allowed")
    expect(ask("ls", ".", workspace)).toBe("Allowed")
  })

  it("allows read, grep, find and ls inside loaded skill directories", () => {
    expect(ask("read", `${skill}/SKILL.md`, workspace, [skill])).toBe("Allowed")
    expect(ask("grep", skill, workspace, [skill])).toBe("Allowed")
    expect(ask("find", skill, workspace, [skill])).toBe("Allowed")
    expect(ask("ls", skill, workspace, [skill])).toBe("Allowed")
  })

  it("refuses read, grep, find and ls outside the workspace and skills", () => {
    expect(ask("read", "/Users/eld/.eld/eld.json", workspace, [skill])).toBe("Refused")
    expect(ask("read", `${workspace}/../group-2/notes.md`, workspace, [skill])).toBe("Refused")
    expect(ask("read", `${workspace}-sibling/notes.md`, workspace, [skill])).toBe("Refused")
    expect(ask("grep", undefined, outside, [skill])).toBe("Refused")
    expect(ask("find", "..", workspace, [skill])).toBe("Refused")
    expect(ask("ls", "/Users/eld", workspace, [skill])).toBe("Refused")
  })

  it("allows edit and write only inside the workspace, never in skills or outside", () => {
    expect(ask("edit", `${workspace}/ontology/notes.md`, workspace, [skill])).toBe("Allowed")
    expect(ask("write", "notes.md", workspace, [skill])).toBe("Allowed")
    expect(ask("edit", `${skill}/SKILL.md`, workspace, [skill])).toBe("Refused")
    expect(ask("write", `${skill}/extra.md`, workspace, [skill])).toBe("Refused")
    expect(ask("edit", "/Users/eld/ontology/notes.md", workspace, [skill])).toBe("Refused")
    expect(ask("write", `${workspace}/../escape.md`, workspace, [skill])).toBe("Refused")
  })

  it("allows other extension tools regardless of path", () => {
    expect(ask("memory", undefined, outside)).toBe("Allowed")
    expect(ask("calendar_list", "/Users/eld", outside)).toBe("Allowed")
  })
})

describe("Workspace extension", () => {
  it.effect("blocks path escapes, symlink escapes, dangling symlinks and symlink loops while allowing workspace and skill reads", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fs.makeTempDirectoryScoped()
      const ws = path.join(root, "workspace")
      const secretDir = path.join(root, "private")
      const secretFile = path.join(secretDir, "secrets.json")
      const skillDir = path.join(root, "skill")
      const skillFile = path.join(skillDir, "SKILL.md")

      yield* fs.makeDirectory(ws, { recursive: true })
      yield* fs.makeDirectory(secretDir, { recursive: true })
      yield* fs.makeDirectory(skillDir, { recursive: true })
      yield* fs.writeFileString(secretFile, "{}")
      yield* fs.writeFileString(skillFile, "# skill")
      yield* fs.symlink(secretFile, path.join(ws, "link-file.json"))
      yield* fs.symlink(secretDir, path.join(ws, "link-dir"))
      yield* fs.symlink(path.join(secretDir, "missing.txt"), path.join(ws, "dangling-file"))
      yield* fs.symlink(path.join(secretDir, "missing-dir"), path.join(ws, "dangling-dir"))
      yield* fs.symlink(path.join(ws, "loop-b"), path.join(ws, "loop-a"))
      yield* fs.symlink(path.join(ws, "loop-a"), path.join(ws, "loop-b"))
      yield* fs.symlink(path.join(ws, "future.md"), path.join(ws, "inside-dangling"))

      const handlers = yield* Effect.promise(async () => {
        const loader = new DefaultResourceLoader({
          cwd: ws,
          agentDir: root,
          extensionFactories: [extension(Directory.make(ws))],
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true
        })

        await loader.reload()

        return loader.getExtensions().extensions[0]?.handlers ?? new Map()
      })

      yield* Effect.promise(async () => {
        for (const handler of handlers.get("before_agent_start") ?? []) {
          await handler({ systemPromptOptions: { sections: {}, skills: [{ baseDir: skillDir }] } })
        }
      })

      const call = (toolName: string, input: Record<string, string>) =>
        Effect.promise(async () => {
          const results = await Promise.all(
            (handlers.get("tool_call") ?? []).map((handler) => handler({ toolName, input }, { cwd: ws }))
          )

          return results.find((each) => each !== undefined)
        })

      expect(yield* call("bash", { command: "ls" })).toMatchObject({ block: true })
      expect(yield* call("powershell", { command: "dir" })).toMatchObject({ block: true })
      expect(yield* call("read", { path: "~" })).toMatchObject({ block: true })
      expect(yield* call("read", { path: `@${secretFile}` })).toMatchObject({ block: true })
      expect(yield* call("read", { path: "@~/.eld/eld.json" })).toMatchObject({ block: true })
      expect(yield* call("read", { path: "@../private/secrets.json" })).toMatchObject({ block: true })
      expect(yield* call("read", { path: pathToFileURL(secretFile).href })).toMatchObject({ block: true })
      expect(yield* call("read", { path: "file://[invalid" })).toMatchObject({ block: true })
      expect(yield* call("read", { path: "link-file.json" })).toMatchObject({ block: true })
      expect(yield* call("write", { path: "link-dir/new.txt" })).toMatchObject({ block: true })
      expect(yield* call("write", { path: "dangling-file" })).toMatchObject({ block: true })
      expect(yield* call("write", { path: "dangling-dir/sub/new.txt" })).toMatchObject({ block: true })
      expect(yield* call("read", { path: "loop-a" })).toMatchObject({ block: true })
      expect(yield* call("read", { path: "loop-a/child" })).toMatchObject({ block: true })
      expect(yield* call("read", { path: skillFile })).toBeUndefined()
      expect(yield* call("edit", { path: skillFile })).toMatchObject({ block: true })
      expect(yield* call("read", { path: "@notes.md" })).toBeUndefined()
      expect(yield* call("read", { path: pathToFileURL(path.join(ws, "notes.md")).href })).toBeUndefined()
      expect(yield* call("write", { path: "inside-dangling" })).toBeUndefined()
      expect(yield* call("write", { path: "ontology/people/new.md" })).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
