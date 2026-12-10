import { Option, Schema } from "effect"
import { isAbsolute, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import type { Directory } from "../Paths.ts"
import type * as Settings from "../Settings/Settings.ts"

const SHELL_TOOLS: ReadonlySet<string> = new Set(["bash", "powershell"])

const READ_TOOLS: ReadonlySet<string> = new Set(["read", "grep", "find", "ls"])

const WRITE_TOOLS: ReadonlySet<string> = new Set(["edit", "write"])

const UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g

const Refusal = Schema.NonEmptyString.pipe(Schema.brand("WorkspaceRefusal"))

export const Verdict = Schema.TaggedUnion({
  Allowed: {},
  Refused: { reason: Refusal }
}).annotate({ identifier: "WorkspaceVerdict" })

export type Verdict = typeof Verdict.Type

export const TargetPath = Schema.String.pipe(Schema.brand("WorkspaceTargetPath"))

export type TargetPath = typeof TargetPath.Type

export const isShell = (tool: Settings.ToolName): boolean => SHELL_TOOLS.has(tool)

export const isFileTool = (tool: Settings.ToolName): boolean => READ_TOOLS.has(tool) || WRITE_TOOLS.has(tool)

export const normalizePath = (input: TargetPath, homeDir: Directory): Option.Option<TargetPath> => {
  let normalized = input.replace(UNICODE_SPACES, " ")

  if (normalized.startsWith("@")) normalized = normalized.slice(1)

  if (normalized === "~") return Option.some(TargetPath.make(homeDir))

  if (normalized.startsWith("~/")) return Option.some(TargetPath.make(join(homeDir, normalized.slice(2))))

  if (normalized.startsWith("file://")) {
    try {
      return Option.some(TargetPath.make(fileURLToPath(normalized)))
    } catch {
      return Option.none()
    }
  }

  return Option.some(TargetPath.make(normalized))
}

const allowed = Verdict.cases.Allowed.make({})

const refused = (reason: string) => Verdict.cases.Refused.make({ reason: Refusal.make(reason) })

const inside = (root: Directory, target: string): boolean => {
  const step = relative(root, target)

  return step === "" || (step !== ".." && !step.startsWith(`..${sep}`) && !isAbsolute(step))
}

export const verdict = (
  tool: Settings.ToolName,
  path: Option.Option<TargetPath>,
  cwd: Directory,
  workspace: Directory,
  readable: ReadonlyArray<Directory>
): Verdict => {
  if (SHELL_TOOLS.has(tool)) {
    return refused("isolated workspaces have no shell; use read, grep, find, ls, edit and write")
  }

  if (!READ_TOOLS.has(tool) && !WRITE_TOOLS.has(tool)) return allowed

  const target = resolve(cwd, Option.getOrElse(path, () => "."))

  if (inside(workspace, target)) return allowed

  if (READ_TOOLS.has(tool) && readable.some((each) => inside(each, target))) return allowed

  return refused(`this isolated session can only access files inside ${workspace}`)
}
