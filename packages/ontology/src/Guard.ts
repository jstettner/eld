import { Option, Schema } from "effect"
import type { Settings } from "eld"
import type { Directory } from "eld/Paths"
import { isAbsolute, relative, resolve } from "node:path"

const READ_TOOLS: ReadonlySet<string> = new Set(["read", "grep", "find", "ls"])

const WRITE_TOOLS: ReadonlySet<string> = new Set(["edit", "write", "dream_delete"])

const Refusal = Schema.NonEmptyString.pipe(Schema.brand("Refusal"))

export const Verdict = Schema.TaggedUnion({
  Allowed: {},
  Refused: { reason: Refusal }
})

export type Verdict = typeof Verdict.Type

const allowed = Verdict.cases.Allowed.make({})

const refused = (reason: string) => Verdict.cases.Refused.make({ reason: Refusal.make(reason) })

const inside = (root: Directory, target: string): boolean => {
  const step = relative(root, target)

  return step === "" || (!step.startsWith("..") && !isAbsolute(step))
}

export const verdict = (
  tool: Settings.ToolName,
  path: Option.Option<string>,
  cwd: Directory,
  tonight: Option.Option<Directory>,
  readable: ReadonlyArray<Directory>
): Verdict => {
  if (tool === "bash") {
    return refused("the dream has no shell; use read, grep, find, ls, edit, write and dream_delete")
  }

  if (!READ_TOOLS.has(tool) && !WRITE_TOOLS.has(tool)) return allowed

  const target = resolve(cwd, Option.getOrElse(path, () => "."))

  if (READ_TOOLS.has(tool) && readable.some((each) => inside(each, target))) return allowed

  return Option.match(tonight, {
    onNone: () => refused("call dream_start first; it gives you tonight's copy of the vault to work in"),
    onSome: (root) => (inside(root, target) ? allowed : refused(`the dream works only inside ${root}`))
  })
}
