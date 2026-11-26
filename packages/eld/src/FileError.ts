import { type PlatformError, Schema } from "effect"

class Unreadable extends Schema.TaggedError<Unreadable>()("Unreadable", {
  cause: Schema.Defect()
}) {
  override get message(): string {
    return "can't be read"
  }
}

class Unwritable extends Schema.TaggedError<Unwritable>()("Unwritable", {
  cause: Schema.Defect()
}) {
  override get message(): string {
    return "can't be written"
  }
}

const Issue = Schema.String.pipe(Schema.brand("FileIssue"))

const FilePath = Schema.String.pipe(Schema.brand("FilePath"))

export class Invalid extends Schema.TaggedError<Invalid>()("Invalid", {
  issue: Issue
}) {
  override get message(): string {
    return `is invalid: ${this.issue}`
  }
}

export class FileError extends Schema.TaggedError<FileError>()("FileError", {
  file: FilePath,
  reason: Schema.Union([Unreadable, Unwritable, Invalid])
}) {
  override get message(): string {
    return `${this.file} ${this.reason.message}`
  }
}

export const unreadable = (file: string) => (cause: PlatformError.PlatformError) =>
  new FileError({ file: FilePath.make(file), reason: new Unreadable({ cause }) })

export const unwritable = (file: string) => (cause: PlatformError.PlatformError) =>
  new FileError({ file: FilePath.make(file), reason: new Unwritable({ cause }) })

export const invalid = (file: string, issue: string) =>
  new FileError({ file: FilePath.make(file), reason: new Invalid({ issue: Issue.make(issue) }) })
