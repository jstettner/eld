import type { InlineExtension } from "@earendil-works/pi-coding-agent"
import { Option } from "effect"
import type { Directory } from "../Paths.ts"
import type * as Settings from "../Settings/Settings.ts"
import type * as Skill from "../Skill.ts"
import * as Time from "../Time.ts"
import * as Environment from "./Environment.ts"

const SECTION = "eld"

export const extension = (
  run: Environment.Run,
  home: Directory,
  person: Settings.Person,
  index: Skill.Index,
  fresh: Environment.Fresh
): InlineExtension => ({
  name: "eld-environment",
  hidden: true,
  factory: (pi) => {
    const zone = Time.resolveZone(Option.fromNullishOr(person.zone))
    const section = Environment.describe(run, home, index, Option.fromNullishOr(person.name), fresh)

    pi.on("before_agent_start", (event) => {
      event.systemPromptOptions.sections[SECTION] = section
    })

    pi.on("context_with_system", (event) => ({
      messages: Environment.stamp(event.messages, zone)
    }))
  }
})
