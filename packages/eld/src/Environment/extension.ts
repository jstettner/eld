import type { InlineExtension } from "@earendil-works/pi-coding-agent"
import { DateTime, Option, Schema } from "effect"
import type * as Trigger from "../Job/Trigger.ts"
import type { Directory } from "../Paths.ts"
import type * as Settings from "../Settings/Settings.ts"
import type * as Skill from "../Skill.ts"
import * as Environment from "./Environment.ts"
import * as Reading from "./Reading.ts"
import * as Repeats from "./Repeats.ts"

const SECTION = "eld"

const decodePath = Schema.decodeUnknownOption(
  Schema.Struct({ path: Schema.String.pipe(Schema.brand("ReadPath")) })
)

const decodeCommand = Schema.decodeUnknownOption(
  Schema.Struct({ command: Reading.ShellCommand })
)

const resolveZone = (zone: Option.Option<Trigger.Zone>): DateTime.TimeZone =>
  Option.getOrElse(Option.flatMap(zone, DateTime.zoneMakeNamed), () => DateTime.zoneMakeLocal())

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
    const zone = resolveZone(Option.fromNullishOr(person.zone))
    const section = Environment.describe(run, home, index, Option.fromNullishOr(person.name), fresh)

    let skills: ReadonlyArray<Reading.Known> = []

    pi.on("before_agent_start", (event) => {
      skills = event.systemPromptOptions.skills.flatMap((skill) =>
        skill.name === "" || skill.filePath === ""
          ? []
          : [{ name: Reading.SkillName.make(skill.name), file: Reading.SkillFile.make(skill.filePath) }]
      )

      event.systemPromptOptions.sections[SECTION] = section
    })

    pi.on("context_with_system", (event) => ({
      messages: Environment.stamp(event.messages, zone)
    }))

    let history: ReadonlyArray<Repeats.Call> = []
    const pending = new Map<string, Repeats.CallKey>()

    pi.on("agent_start", () => {
      history = []
      pending.clear()
    })

    pi.on("tool_call", (event) => {
      const key = Repeats.keyOf(event.toolName, Repeats.Arguments.make(JSON.stringify(event.input)))

      const refusal = Option.orElse(
        event.toolName === "bash"
          ? Option.flatMap(
            decodeCommand(event.input),
            ({ command }) => Option.orElse(Reading.skillThroughShell(command), () => Reading.toolThroughShell(command))
          )
          : Option.none(),
        () => Repeats.repeated(history, key)
      )

      if (Option.isNone(refusal)) pending.set(event.toolCallId, key)

      return Option.match(refusal, {
        onNone: () => undefined,
        onSome: (reason) => ({ block: true, reason })
      })
    })

    pi.on("tool_result", (event) => {
      const key = pending.get(event.toolCallId)

      pending.delete(event.toolCallId)

      if (key !== undefined) {
        history = [
          ...history,
          {
            key,
            result: Repeats.digestOf(
              event.content.map((part) => (part.type === "text" ? part.text : "")).join("\n")
            )
          }
        ]
      }

      const hint = event.toolName === "read" && event.isError
        ? Option.flatMap(decodePath(event.input), ({ path }) => Reading.missedSkill(path, skills))
        : Option.none()

      return Option.match(hint, {
        onNone: () => undefined,
        onSome: (text) => ({ content: [...event.content, { type: "text" as const, text }] })
      })
    })
  }
})
