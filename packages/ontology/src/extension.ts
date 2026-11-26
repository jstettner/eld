import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { Layer, ManagedRuntime, Option, Schema } from "effect"
import { Settings } from "eld"
import { Home } from "eld/Home"
import { Directory } from "eld/Paths"
import { realpathSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { Type } from "typebox"
import * as Dream from "./Dream.ts"
import * as Guard from "./Guard.ts"

const services = Home.layer.pipe(Layer.provideMerge(NodeServices.layer))

const runtime = ManagedRuntime.make(services)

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

export default function(pi: ExtensionAPI) {
  pi.on("session_shutdown", () => runtime.dispose())

  let current: Option.Option<Dream.Run> = Option.none()
  let skills: ReadonlyArray<Directory> = []

  pi.on("before_agent_start", (event) => {
    skills = event.systemPromptOptions.skills.map((skill) => Directory.make(real(skill.baseDir)))
  })

  pi.on("tool_call", (event, ctx) => {
    const target = Option.map(decodePath(event.input), (input) => real(resolve(ctx.cwd, input.path)))

    const verdict = Guard.verdict(
      Settings.ToolName.make(event.toolName),
      target,
      Directory.make(real(ctx.cwd)),
      Option.map(current, (dream) => Directory.make(real(dream.directory))),
      skills
    )

    return Guard.Verdict.match(verdict, {
      Allowed: () => undefined,
      Refused: ({ reason }) => ({ block: true, reason })
    })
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
