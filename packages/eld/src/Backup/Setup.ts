import { Schema } from "effect"
import * as Time from "../Time.ts"

export const Account = Schema.String.check(Schema.isPattern(/^[a-z_][a-z0-9_.-]*$/)).pipe(Schema.brand("AccountName"))

export type Account = typeof Account.Type

export const Remote = Schema.NonEmptyString.pipe(Schema.brand("BackupRemote"))

export type Remote = typeof Remote.Type

export const Setup = Schema.Struct({ account: Account, remote: Remote, every: Time.Minutes }).annotate({
  identifier: "BackupSetup"
})

export type Setup = typeof Setup.Type
