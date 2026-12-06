import { Schema } from "effect"
import { isAbsolute } from "node:path"

export const absolute = Schema.makeFilter((path: string) => isAbsolute(path) || "an absolute path")

export const Directory = Schema.String.check(absolute).pipe(Schema.brand("Directory"))

export type Directory = typeof Directory.Type

export const File = Schema.String.check(absolute).pipe(Schema.brand("File"))

export type File = typeof File.Type
