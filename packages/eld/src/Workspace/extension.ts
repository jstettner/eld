import type { InlineExtension } from "@earendil-works/pi-coding-agent"
import { Option, Schema } from "effect"
import { lstatSync, readlinkSync, realpathSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, resolve } from "node:path"
import { Directory } from "../Paths.ts"
import * as Settings from "../Settings/Settings.ts"
import * as Guard from "./Guard.ts"

const MAX_SYMLINK_HOPS = 40

const decodeErrorCode = Schema.decodeUnknownOption(
  Schema.Struct({ code: Schema.String.pipe(Schema.brand("SystemErrorCode")) })
)

const real = (raw: string, hops = 0): Option.Option<string> => {
  if (hops > MAX_SYMLINK_HOPS) return Option.none()

  const normalized = resolve(raw)

  try {
    return Option.some(realpathSync(normalized))
  } catch {
    let link: Option.Option<string>

    try {
      const stat = lstatSync(normalized)

      if (!stat.isSymbolicLink()) return Option.none()

      link = Option.some(readlinkSync(normalized))
    } catch (error) {
      if (!Option.exists(decodeErrorCode(error), ({ code }) => code === "ENOENT")) return Option.none()

      link = Option.none()
    }

    return Option.match(link, {
      onSome: (target) => real(resolve(dirname(normalized), target), hops + 1),
      onNone: () => {
        const parent = dirname(normalized)

        return parent === normalized
          ? Option.some(normalized)
          : Option.map(real(parent, hops), (resolvedParent) => resolve(resolvedParent, basename(normalized)))
      }
    })
  }
}

const decodePath = Schema.decodeUnknownOption(Schema.Struct({ path: Guard.TargetPath }))

export const extension = (workspace: Directory): InlineExtension => ({
  name: "eld-workspace",
  hidden: true,
  factory: (pi) => {
    const home = Directory.make(homedir())
    let skills: ReadonlyArray<Directory> = []

    pi.on("before_agent_start", (event) => {
      skills = event.systemPromptOptions.skills.flatMap((skill) =>
        Option.toArray(Option.map(real(skill.baseDir), Directory.make))
      )
    })

    pi.on("tool_call", (event, ctx) => {
      const tool = Settings.ToolName.make(event.toolName)

      if (Guard.isShell(tool)) {
        return Guard.Verdict.match(Guard.verdict(tool, Option.none(), workspace, workspace, skills), {
          Allowed: () => undefined,
          Refused: ({ reason }) => ({ block: true, reason })
        })
      }

      if (!Guard.isFileTool(tool)) return undefined

      const resolvedWorkspace = real(workspace)
      const resolvedCwd = real(ctx.cwd)

      if (Option.isNone(resolvedWorkspace) || Option.isNone(resolvedCwd)) {
        return { block: true, reason: `this isolated session can only access files inside ${workspace}` }
      }

      const target = Option.match(decodePath(event.input), {
        onNone: () => Option.some(Option.none<Guard.TargetPath>()),
        onSome: ({ path }) =>
          Option.flatMap(
            Guard.normalizePath(path, home),
            (normalized) =>
              Option.map(real(resolve(ctx.cwd, normalized)), (resolved) => Option.some(Guard.TargetPath.make(resolved)))
          )
      })

      if (Option.isNone(target)) {
        return { block: true, reason: `this isolated session can only access files inside ${workspace}` }
      }

      const verdict = Guard.verdict(
        tool,
        target.value,
        Directory.make(resolvedCwd.value),
        Directory.make(resolvedWorkspace.value),
        skills
      )

      return Guard.Verdict.match(verdict, {
        Allowed: () => undefined,
        Refused: ({ reason }) => ({ block: true, reason })
      })
    })
  }
})
