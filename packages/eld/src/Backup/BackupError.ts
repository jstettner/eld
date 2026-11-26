import { Schema } from "effect"
import { Directory } from "../Paths.ts"
import { Account, Remote } from "./Setup.ts"

const Command = Schema.String.pipe(Schema.brand("BackupCommand"))

const ExitCode = Schema.Int.pipe(Schema.brand("ExitCode"))

class NotPermitted extends Schema.TaggedError<NotPermitted>()("NotPermitted", { account: Account }) {
  override get message(): string {
    return `this account can't run commands as ${this.account} without a password; allow it with a sudoers rule such as \`<you> ALL=(${this.account}) NOPASSWD: ALL\``
  }
}

class Unreachable extends Schema.TaggedError<Unreachable>()("Unreachable", { remote: Remote }) {
  override get message(): string {
    return `git can't reach ${this.remote}; check the address and that this account can push to it`
  }
}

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

class NotEnabled extends Schema.TaggedError<NotEnabled>()("NotEnabled", { account: Account }) {
  override get message(): string {
    return `backup isn't enabled for ${this.account}; run \`eld backup enable --account ${this.account} --to <git remote>\``
  }
}

class BackupError extends Schema.TaggedError<BackupError>()("BackupError", {
  reason: Schema.Union([NotPermitted, Unreachable, Failed, NotRun, NotArchive, NotEmpty, NotEnabled])
}) {
  override get message(): string {
    return this.reason.message
  }
}

export const notPermitted = (account: string) =>
  new BackupError({ reason: new NotPermitted({ account: Account.make(account) }) })

export const unreachable = (remote: string) =>
  new BackupError({ reason: new Unreachable({ remote: Remote.make(remote) }) })

export const failed = (command: ReadonlyArray<string>, exitCode: number) =>
  new BackupError({
    reason: new Failed({ command: Command.make(command.join(" ")), exitCode: ExitCode.make(exitCode) })
  })

export const notRun = (command: ReadonlyArray<string>) => (cause: unknown) =>
  new BackupError({ reason: new NotRun({ command: Command.make(command.join(" ")), cause }) })

export const notArchive = () => new BackupError({ reason: new NotArchive({}) })

export const notEmpty = (directory: Directory) => new BackupError({ reason: new NotEmpty({ directory }) })

export const notEnabled = (account: string) =>
  new BackupError({ reason: new NotEnabled({ account: Account.make(account) }) })
