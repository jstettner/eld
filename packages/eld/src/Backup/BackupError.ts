import { Schema } from "effect"
import { Directory } from "../Paths.ts"

const Command = Schema.String.pipe(Schema.brand("BackupCommand"))

const ExitCode = Schema.Int.pipe(Schema.brand("ExitCode"))

class Failed extends Schema.TaggedError<Failed>()("Failed", { command: Command, exitCode: ExitCode }) {
  override get message(): string {
    return `\`${this.command}\` failed (exit code ${this.exitCode})`
  }
}

class NotRun extends Schema.TaggedError<NotRun>()("NotRun", { command: Command, cause: Schema.Defect() }) {
  override get message(): string {
    return `\`${this.command}\` couldn't be run`
  }
}

class NotArchive extends Schema.TaggedError<NotArchive>()("NotArchive", {}) {
  override get message(): string {
    return "that isn't an eld backup: it has no readable manifest.json"
  }
}

class NotEmpty extends Schema.TaggedError<NotEmpty>()("NotEmpty", { directory: Directory }) {
  override get message(): string {
    return `${this.directory} already has eld's data; restore only into an account eld hasn't set up`
  }
}

class NotConfigured extends Schema.TaggedError<NotConfigured>()("NotConfigured", {}) {
  override get message(): string {
    return "eld.json has no `backup`; add one with the git remote to back up to (`to`) and a token for it"
  }
}

class BackupError extends Schema.TaggedError<BackupError>()("BackupError", {
  reason: Schema.Union([Failed, NotRun, NotArchive, NotEmpty, NotConfigured])
}) {
  override get message(): string {
    return this.reason.message
  }
}

export const failed = (command: ReadonlyArray<string>, exitCode: number) =>
  new BackupError({
    reason: new Failed({ command: Command.make(command.join(" ")), exitCode: ExitCode.make(exitCode) })
  })

export const notRun = (command: ReadonlyArray<string>) => (cause: unknown) =>
  new BackupError({ reason: new NotRun({ command: Command.make(command.join(" ")), cause }) })

export const notArchive = () => new BackupError({ reason: new NotArchive({}) })

export const notEmpty = (directory: Directory) => new BackupError({ reason: new NotEmpty({ directory }) })

export const notConfigured = () => new BackupError({ reason: new NotConfigured({}) })
