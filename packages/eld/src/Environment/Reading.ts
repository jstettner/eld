import { Option, Schema } from "effect"

export const Refusal = Schema.NonEmptyString.pipe(Schema.brand("ReadingRefusal"))

export type Refusal = typeof Refusal.Type

const READS_SKILL = /\b(cat|head|tail|less|more|bat|nl|sed\s+-n|awk)\b[^|;&]*\bSKILL\.md\b/

export const skillThroughShell = (command: string): Option.Option<Refusal> =>
  READS_SKILL.test(command)
    ? Option.some(
      Refusal.make(
        "Load a skill with the read tool on its SKILL.md, not the shell: read shows it as a skill and returns it whole."
      )
    )
    : Option.none()

export const SkillName = Schema.NonEmptyString.pipe(Schema.brand("ReadingSkillName"))

export type SkillName = typeof SkillName.Type

export const SkillFile = Schema.NonEmptyString.pipe(Schema.brand("ReadingSkillFile"))

export type SkillFile = typeof SkillFile.Type

export const Hint = Schema.NonEmptyString.pipe(Schema.brand("ReadingHint"))

export type Hint = typeof Hint.Type

export interface Known {
  readonly name: SkillName
  readonly file: SkillFile
}

export const missedSkill = (path: string, skills: ReadonlyArray<Known>): Option.Option<Hint> => {
  const parts = path.split("/")

  if (parts.at(-1) !== "SKILL.md") return Option.none()

  return Option.map(
    Option.fromNullishOr(skills.find((skill) => skill.name === parts.at(-2) && skill.file !== path)),
    (skill) => Hint.make(`The ${skill.name} skill is at ${skill.file}: read that path.`)
  )
}
