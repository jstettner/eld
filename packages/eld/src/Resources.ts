import { DefaultResourceLoader, getAgentDir } from "@earendil-works/pi-coding-agent"
import { Effect, Option, Schema } from "effect"
import * as Skill from "./Skill.ts"

const Location = Schema.String.pipe(Schema.brand("ResourceLocation"))

const Message = Schema.String.pipe(Schema.brand("ResourceMessage"))

export const Problem = Schema.Struct({ path: Location, message: Message }).annotate({ identifier: "ResourceProblem" })

export type Problem = typeof Problem.Type

class Unloadable extends Schema.TaggedError<Unloadable>()("Unloadable", { cause: Schema.Defect() }) {
  override get message(): string {
    return "pi couldn't load the session's extensions and skills"
  }
}

const problem = (path: Option.Option<string>, message: string): Problem => ({
  path: Location.make(Option.getOrElse(path, () => "a skill")),
  message: Message.make(message)
})

export const problems = Effect.fn("Resources.problems")(function*(
  cwd: string,
  resources: { readonly extensions: ReadonlyArray<string>; readonly skills: ReadonlyArray<string> }
) {
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir: getAgentDir(),
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    additionalExtensionPaths: [...resources.extensions],
    additionalSkillPaths: [Skill.directory, ...resources.skills]
  })

  yield* Effect.tryPromise({ try: () => loader.reload(), catch: (cause) => new Unloadable({ cause }) })

  const extensions = loader.getExtensions()

  return [
    ...extensions.errors.map(({ path, error }) => problem(Option.some(path), error)),
    ...(extensions.warnings ?? []).map(({ path, warning }) => problem(Option.some(path), warning)),
    ...loader.getSkills().diagnostics.map(({ path, message }) => problem(Option.fromNullishOr(path), message))
  ]
})
