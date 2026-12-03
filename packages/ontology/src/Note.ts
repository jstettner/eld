import { Schema } from "effect"

export const Path = Schema.String.check(Schema.isPattern(/\.md$/)).pipe(Schema.brand("NotePath"))

export type Path = typeof Path.Type

export const Text = Schema.String.pipe(Schema.brand("NoteText"))

export type Text = typeof Text.Type

export const Note = Schema.Struct({ path: Path, text: Text }).annotate({ identifier: "Note" })

export type Note = typeof Note.Type
