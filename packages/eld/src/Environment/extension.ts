import type { InlineExtension } from "@earendil-works/pi-coding-agent"
import { DateTime, Effect, Layer, Option, Schema } from "effect"
import * as Extension from "../Extension.ts"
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
  Schema.Struct({ command: Schema.String.pipe(Schema.brand("ShellCommand")) })
)

const CLOCK = "eld-clock"

const CALENDAR = "eld-calendar"

const personal = (zone: Option.Option<Trigger.Zone>) =>
  Option.match(Option.flatMap(zone, DateTime.zoneMakeNamed), {
    onNone: () => Effect.sync(DateTime.zoneMakeLocal),
    onSome: Effect.succeed
  })

const local = (zone: Option.Option<Trigger.Zone>) =>
  Effect.all([DateTime.now, personal(zone)]).pipe(Effect.map(([now, named]) => DateTime.setZone(now, named)))

export const extension = (
  run: Environment.Run,
  home: Directory,
  person: Settings.Person,
  index: Skill.Index
): InlineExtension => ({
  name: "eld-environment",
  hidden: true,
  factory: (pi) => {
    const runtime = Extension.runtime(pi, Layer.empty)
    const zone = Option.fromNullishOr(person.zone)
    const section = Environment.describe(run, home, index, Option.fromNullishOr(person.name))

    let skills: ReadonlyArray<Reading.Known> = []

    pi.on("before_agent_start", (event) => {
      skills = event.systemPromptOptions.skills.flatMap((skill) =>
        skill.name === "" || skill.filePath === ""
          ? []
          : [{ name: Reading.SkillName.make(skill.name), file: Reading.SkillFile.make(skill.filePath) }]
      )

      event.systemPromptOptions.sections[SECTION] = section
      const now = runtime.runSync(local(zone))

      event.systemPromptOptions.sections[CALENDAR] = Environment.calendar(now)
      event.systemPromptOptions.sections[CLOCK] = Environment.clock(now)
    })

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
          ? Option.flatMap(decodeCommand(event.input), ({ command }) => Reading.skillThroughShell(command))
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
