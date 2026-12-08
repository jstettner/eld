import type { InlineExtension } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { DateTime, Effect, FileSystem, Option, Schema } from "effect"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import * as Extension from "../Extension.ts"
import type * as Trigger from "../Job/Trigger.ts"
import { Directory } from "../Paths.ts"
import type * as Settings from "../Settings/Settings.ts"
import * as Calibration from "../Signal/Calibration.ts"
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
    const runtime = Extension.runtime(pi, NodeServices.layer)
    const calibrationDir = Directory.make(join(home, "calibration"))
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

    pi.on("tool_result", async (event, ctx) => {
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

      if (Option.isSome(hint)) {
        return { content: [...event.content, { type: "text" as const, text: hint.value }] }
      }

      if (!event.isError && (event.toolName === "write" || event.toolName === "edit")) {
        const rawTarget = Option.map(
          decodePath(event.input),
          ({ path }) => resolve(ctx.cwd, path.replace(/^@/, "").replace(/^~(?=\/|$)/, homedir()))
        )

        if (Option.isSome(rawTarget)) {
          const notice = await runtime.runPromise(
            Effect.gen(function*() {
              const fs = yield* FileSystem.FileSystem

              const canonicalDir = Directory.make(
                yield* fs.realPath(calibrationDir).pipe(Effect.orElseSucceed(() => calibrationDir))
              )

              const canonicalTarget = yield* fs.realPath(rawTarget.value).pipe(
                Effect.orElseSucceed(() => rawTarget.value)
              )

              const targetFile = Calibration.within(canonicalDir, canonicalTarget)

              if (Option.isNone(targetFile)) return Option.none<Calibration.Notice>()

              return yield* fs.readFileString(targetFile.value).pipe(
                Effect.map((text) =>
                  Calibration.audit(targetFile.value, Calibration.NoteText.make(text), canonicalDir)
                ),
                Effect.orElseSucceed(() => Option.none<Calibration.Notice>())
              )
            })
          )

          if (Option.isSome(notice)) {
            return { content: [...event.content, { type: "text" as const, text: `\n\n[Calibration] ${notice.value}` }] }
          }
        }
      }

      return undefined
    })
  }
})
