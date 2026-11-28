import { Record, Schema } from "effect"
import * as Conventions from "./Conventions.ts"

export const Fingerprint = Schema.String.pipe(Schema.brand("FileFingerprint"))

export type Fingerprint = typeof Fingerprint.Type

export const Snapshot = Schema.Record(Conventions.VaultPath, Fingerprint).annotate({ identifier: "VaultFingerprints" })

export type Snapshot = typeof Snapshot.Type

export const fingerprint = (modified: number, size: number): Fingerprint => Fingerprint.make(`${modified}:${size}`)

export const changed = (before: Snapshot, after: Snapshot): ReadonlyArray<Conventions.VaultPath> =>
  Record.keys(after).filter((path) => before[path] !== after[path])
