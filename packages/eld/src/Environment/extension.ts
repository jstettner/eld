import type { InlineExtension } from "@earendil-works/pi-coding-agent"
import { DateTime, Effect, Layer, Option, Schema } from "effect"
import * as Extension from "../Extension.ts"
import type * as Trigger from "../Job/Trigger.ts"
import type { Directory } from "../Paths.ts"
import type * as Skill from "../Skill.ts"
import * as Environment from "./Environment.ts"
import * as Reading from "./Reading.ts"

const SECTION = "eld"

const decodeCommand = Schema.decodeUnknownOption(
  Schema.Struct({ command: Schema.String.pipe(Schema.brand("ShellCommand")) })
)

const CLOCK = "eld-clock"

const personal = (zone: Option.Option<Trigger.Zone>) =>
  Option.match(Option.flatMap(zone, DateTime.zoneMakeNamed), {
    onNone: () => Effect.sync(DateTime.zoneMakeLocal),
    onSome: Effect.succeed
  })

const clock = (zone: Option.Option<Trigger.Zone>) =>
  Effect.all([DateTime.now, personal(zone)]).pipe(
    Effect.map(([now, named]) => Environment.clock(DateTime.setZone(now, named)))
  )

export const extension = (
  run: Environment.Run,
  home: Directory,
  zone: Option.Option<Trigger.Zone>,
  index: Skill.Index
): InlineExtension => ({
  name: "eld-environment",
  hidden: true,
  factory: (pi) => {
    const runtime = Extension.runtime(pi, Layer.empty)
    const section = Environment.describe(run, home, index)

    pi.on("before_agent_start", (event) => {
      event.systemPromptOptions.sections[SECTION] = section
      event.systemPromptOptions.sections[CLOCK] = runtime.runSync(clock(zone))
    })

    pi.on("tool_call", (event) => {
      if (event.toolName !== "bash") return undefined

      return Option.match(
        Option.flatMap(decodeCommand(event.input), ({ command }) => Reading.skillThroughShell(command)),
        {
          onNone: () => undefined,
          onSome: (reason) => ({ block: true, reason })
        }
      )
    })
  }
})
