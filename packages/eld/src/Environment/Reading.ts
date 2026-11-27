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
