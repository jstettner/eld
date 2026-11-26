import type { InlineExtension } from "@earendil-works/pi-coding-agent"
import { DateTime, Effect, Layer, Option } from "effect"
import * as Extension from "../Extension.ts"
import type * as Trigger from "../Job/Trigger.ts"
import type { Directory } from "../Paths.ts"
import type * as Skill from "../Skill.ts"
import * as Environment from "./Environment.ts"

const SECTION = "eld"

const personal = (zone: Option.Option<Trigger.Zone>) =>
  Option.match(Option.flatMap(zone, DateTime.zoneMakeNamed), {
    onNone: () => Effect.sync(DateTime.zoneMakeLocal),
    onSome: Effect.succeed
  })

const current = (run: Environment.Run, home: Directory, zone: Option.Option<Trigger.Zone>, index: Skill.Index) =>
  Effect.all([DateTime.now, personal(zone)]).pipe(
    Effect.map(([now, named]) => Environment.describe(run, DateTime.setZone(now, named), home, index))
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

    pi.on("before_agent_start", (event) => {
      event.systemPromptOptions.sections[SECTION] = runtime.runSync(current(run, home, zone, index))
    })
  }
})
