import { Schema } from "effect"

export const ExitCode = Schema.Int.pipe(Schema.brand("ExitCode"))

export type ExitCode = typeof ExitCode.Type
