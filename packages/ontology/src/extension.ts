import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { Effect, Layer, Option, Result, Schema } from "effect"
import { Extension, Settings } from "eld"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import { realpathSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, resolve } from "node:path"
import { Type } from "typebox"
import * as Dream from "./Dream.ts"
import type * as Graph from "./Graph.ts"
import * as Guard from "./Guard.ts"
import * as Upkeep from "./Upkeep.ts"

const real = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    const parent = dirname(path)

    return parent === path ? path : resolve(real(parent), path.slice(parent.length + 1))
  }
}

const ToolPath = Schema.String.pipe(Schema.brand("ToolPath"))

const decodePath = Schema.decodeUnknownOption(Schema.Struct({ path: ToolPath }))

const expand = (input: string, base: string): string =>
  resolve(base, input.replace(/^@/, "").replace(/^~(?=\/|$)/, homedir()))

export const attach = (pi: ExtensionAPI, homeLayer: Layer.Layer<Home>) => {
  const runtime = Extension.runtime(pi, homeLayer.pipe(Layer.provideMerge(NodeServices.layer)))

  let current: Option.Option<Dream.Run> = Option.none()
  let skills: ReadonlyArray<Directory> = []
  let calibration: Option.Option<Directory> = Option.none()

  pi.on("before_agent_start", async (event) => {
    skills = event.systemPromptOptions.skills.map((skill) => Directory.make(real(skill.baseDir)))

    if (Option.isNone(calibration)) {
      const home = await runtime.runPromise(Effect.service(Home))

      calibration = Option.some(Directory.make(real(home.calibration)))
    }
  })

  pi.on("tool_call", (event, ctx) => {
    const base = event.toolName === "dream_delete" && Option.isSome(current) ? current.value.worktree : ctx.cwd
    const target = Option.map(decodePath(event.input), (input) => real(expand(input.path, base)))

    const verdict = Guard.verdict(
      Settings.ToolName.make(event.toolName),
      target,
      Directory.make(real(ctx.cwd)),
      Option.map(current, (dream) => Directory.make(real(dream.directory))),
      [...skills, ...Option.toArray(calibration)]
    )

    return Guard.Verdict.match(verdict, {
      Allowed: () => undefined,
      Refused: ({ reason }) => ({ block: true, reason })
    })
  })

  pi.on("tool_result", async (event, ctx) => {
    if (event.isError || event.toolName !== "read" || Option.isNone(current)) return undefined

    const parsed = decodePath(event.input)

    if (Option.isNone(parsed)) return undefined

    const worktree = Directory.make(real(current.value.worktree))
    const file = File.make(real(expand(parsed.value.path, ctx.cwd)))

    const footer = await runtime.runPromise(
      Upkeep.readFooter(worktree, file).pipe(Effect.orElseSucceed(() => Option.none<Graph.Footer>()))
    )

    return Option.isNone(footer)
      ? undefined
      : { content: [...event.content, { type: "text" as const, text: `\n\n${footer.value}` }] }
  })

  pi.registerTool({
    name: "dream_start",
    label: "Start the dream",
    description:
      "Commits the live vault, makes tonight's copy of it to work in, and returns that copy's path, where to write your report, and an overview of every note. Call it once, before anything else.",
    parameters: Type.Object({}),
    async execute() {
      if (Option.isSome(current)) throw new Error(`the dream already started; work in ${current.value.worktree}`)

      const { run: started, overview } = await runtime.runPromise(Dream.start())

      current = Option.some(started)

      return {
        content: [{
          type: "text",
          text: [
            `Work in: ${started.worktree}`,
            `Write your report to: ${started.report}`,
            `Run: ${started.id}`,
            "",
            "Overview of every note:",
            overview
          ].join("\n")
        }],
        details: undefined
      }
    }
  })

  pi.registerTool({
    name: "dream_delete",
    label: "Retire a note in the dream",
    description:
      "Deletes a retired .md note inside tonight's worktree copy of the vault so the deletion is included in the review patch. Call only after folding any durable residue and repointing inbound links.",
    parameters: Type.Object({
      path: Type.String({ description: "Path to the .md note inside tonight's worktree" })
    }),
    async execute(_id, params) {
      if (Option.isNone(current)) throw new Error("the dream hasn't started; call dream_start first")

      const parsed = Schema.decodeResult(Schema.Struct({ path: Dream.DeleteTarget }))(params)

      if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)

      const removed = await runtime.runPromise(Dream.remove(current.value, parsed.success.path))

      return { content: [{ type: "text", text: `Deleted ${removed}.` }], details: undefined }
    }
  })

  pi.registerTool({
    name: "dream_finish",
    label: "Finish the dream",
    description:
      "Commits tonight's changes, saves them as a patch for the user's review, and closes the copy. Call it once, last, after writing your report.",
    parameters: Type.Object({}),
    async execute() {
      if (Option.isNone(current)) throw new Error("the dream hasn't started; call dream_start first")

      const finished = await runtime.runPromise(Dream.finish(current.value))
      const summary = `${finished.files.length} notes changed. The patch is at ${finished.patch}.`

      current = Option.none()

      return {
        content: [{
          type: "text",
          text: finished.reported ? summary : `${summary} No report was written, so the review will have only the diff.`
        }],
        details: undefined
      }
    }
  })
}

export default function(pi: ExtensionAPI) {
  attach(pi, Home.layer.pipe(Layer.provide(NodeServices.layer), Layer.orDie))
}
