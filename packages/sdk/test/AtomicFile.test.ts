import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"
import * as AtomicFile from "../src/AtomicFile.ts"
import { File } from "../src/Paths.ts"

const Count = Schema.Int.pipe(Schema.brand("TestAtomicCount"))

const Payload = Schema.Struct({ count: Count }).annotate({ identifier: "TestAtomicPayload" })

const writePayload = AtomicFile.writeJson(Payload)

const writePrivatePayload = AtomicFile.writePrivateJson(Payload)

describe("AtomicFile", () => {
  it.effect("creates missing parent directories, writes schema-encoded JSON atomically, and leaves no temp files", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fs.makeTempDirectoryScoped()
      const nested = path.join(root, "sub", "dir")
      const target = File.make(path.join(nested, "state.json"))

      yield* writePayload(target, { count: Count.make(1) })
      yield* writePayload(target, { count: Count.make(2) })

      expect(JSON.parse(yield* fs.readFileString(target))).toEqual({ count: 2 })
      expect(yield* fs.readDirectory(nested)).toEqual(["state.json"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("restricts private JSON files to owner-only permissions", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fs.makeTempDirectoryScoped()
      const target = File.make(path.join(root, "secrets.json"))

      yield* writePrivatePayload(target, { count: Count.make(7) })

      expect(JSON.parse(yield* fs.readFileString(target))).toEqual({ count: 7 })
      expect(((yield* fs.stat(target)).mode & 0o777).toString(8)).toBe("600")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.effect("cleans up the temporary file and fails with FileError when renaming onto a directory fails", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fs.makeTempDirectoryScoped()
      const dir = File.make(path.join(root, "target-dir"))

      yield* fs.makeDirectory(dir)

      const error = yield* AtomicFile.writeString(dir, "nope").pipe(Effect.flip)

      expect(error._tag).toBe("FileError")
      expect(error.reason._tag).toBe("Unwritable")
      expect(yield* fs.readDirectory(root)).toEqual(["target-dir"])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
