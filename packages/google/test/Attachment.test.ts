import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Option, Path, Sink, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import * as Paths from "eld/Paths"
import { fileURLToPath } from "node:url"
import * as Attachment from "../src/Attachment.ts"
import * as Mail from "../src/Mail/Mail.ts"
import * as Wire from "../src/Wire.ts"

const fixturePath = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))

const loadFixture = (name: string) =>
  Effect.flatMap(
    FileSystem.FileSystem,
    (fs) => fs.readFile(fixturePath(name)).pipe(Effect.map((bytes) => Uint8Array.from(bytes)))
  )

const part = (fields: {
  readonly id?: string
  readonly filename?: string
  readonly mimeType: string
  readonly charset?: string
}): Mail.AttachmentPart => ({
  attachment: {
    id: Wire.PartId.make(fields.id ?? "1"),
    filename: fields.filename === undefined ? undefined : Wire.Filename.make(fields.filename),
    mimeType: Wire.MimeType.make(fields.mimeType),
    size: Wire.ByteSize.make(0),
    inline: Mail.Attachment.fields.inline.make(false)
  },
  source: Mail.AttachmentSource.cases.Empty.make({}),
  charset: fields.charset === undefined ? undefined : Mail.Charset.make(fields.charset)
})

const cleanupTemp = (file: Paths.File | undefined) =>
  Effect.gen(function*() {
    if (file === undefined) return

    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    yield* Effect.addFinalizer(() => fs.remove(path.dirname(file), { recursive: true }).pipe(Effect.ignore))
  })

const fakeSpawner = (
  answer: (command: string, args: ReadonlyArray<string>) => { readonly exitCode: number; readonly stdout: string }
) =>
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make((command) =>
      Effect.gen(function*() {
        if (!ChildProcess.isStandardCommand(command)) return yield* Effect.die("a piped command")

        const { exitCode, stdout } = answer(command.command, command.args.map(String))
        const bytes = new TextEncoder().encode(stdout)

        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(1),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(exitCode)),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: bytes.byteLength === 0 ? Stream.empty : Stream.make(bytes),
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void)
        })
      })
    )
  )

describe("Attachment.read", () => {
  it.live("decodes text attachments using their declared charset and sniffs UTF-8 octet-streams", () =>
    Effect.gen(function*() {
      const latin1 = new Uint8Array([0x63, 0x61, 0x66, 0xe9])

      const decoded = yield* Attachment.read(
        part({ filename: "menu.txt", mimeType: "text/plain", charset: "iso-8859-1" }),
        latin1,
        Option.none()
      )

      expect(decoded.text).toBe("café")
      expect(decoded.size).toBe(4)
      expect(decoded.path).toBeUndefined()

      const sniffed = yield* Attachment.read(
        part({ filename: "notes.csv", mimeType: "application/octet-stream", charset: "bogus-charset" }),
        new TextEncoder().encode("a,b\n1,2"),
        Option.none()
      )

      expect(sniffed.text).toBe("a,b\n1,2")
    }).pipe(Effect.provide(NodeServices.layer)))

  it.live.skipIf(process.platform !== "darwin")(
    "extracts text and page counts from real PDF fixtures with PDFKit on macOS, and saves scanned or corrupt PDFs",
    () =>
      Effect.gen(function*() {
        const pdf = yield* loadFixture("sample.pdf")

        const readable = yield* Attachment.read(
          part({ filename: "itinerary.pdf", mimeType: "application/pdf" }),
          pdf,
          Option.none()
        )

        expect(readable.pages).toBe(2)
        expect(readable.text).toContain("Flight confirmation ABC123")
        expect(readable.text).toContain("Gate B12")
        expect(readable.path).toBeUndefined()

        const genericPdf = yield* Attachment.read(
          part({ filename: "ticket.pdf", mimeType: "application/octet-stream" }),
          pdf,
          Option.none()
        )

        expect(genericPdf.text).toContain("Flight confirmation ABC123")

        const scanned = yield* Attachment.read(
          part({ filename: "scan.pdf", mimeType: "application/pdf" }),
          yield* loadFixture("scanned.pdf"),
          Option.none()
        )

        yield* cleanupTemp(scanned.path)

        expect(scanned.text).toBeUndefined()
        expect(scanned.pages).toBe(1)
        expect(scanned.path).toMatch(/scan\.pdf$/)

        const corrupt = yield* Attachment.read(
          part({ filename: "broken.pdf", mimeType: "application/pdf" }),
          new TextEncoder().encode("not a pdf"),
          Option.none()
        )

        yield* cleanupTemp(corrupt.path)

        expect(corrupt.text).toBeUndefined()
        expect(corrupt.pages).toBeUndefined()
        expect(corrupt.path).toMatch(/broken\.pdf$/)
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live("falls back to pdftotext for PDFs, and saves the file when no extractor succeeds", () =>
    Effect.gen(function*() {
      const pdf = yield* loadFixture("sample.pdf")

      const poppler = Layer.merge(
        NodeServices.layer,
        fakeSpawner((command) =>
          command === "pdftotext"
            ? { exitCode: 0, stdout: "Page one\fPage two\f" }
            : { exitCode: 1, stdout: "" }
        )
      )

      const extracted = yield* Attachment.read(
        part({ filename: "invoice.pdf", mimeType: "application/pdf" }),
        pdf,
        Option.none()
      ).pipe(Effect.provide(poppler))

      expect(extracted.pages).toBe(2)
      expect(extracted.text).toBe("Page one\n\nPage two")
      expect(extracted.path).toBeUndefined()

      const missing = Layer.merge(
        NodeServices.layer,
        fakeSpawner(() => ({ exitCode: 127, stdout: "" }))
      )

      const saved = yield* Attachment.read(
        part({ filename: "unavailable.pdf", mimeType: "application/pdf" }),
        pdf,
        Option.none()
      ).pipe(Effect.provide(missing))

      yield* cleanupTemp(saved.path)

      expect(saved.text).toBeUndefined()
      expect(saved.pages).toBeUndefined()
      expect(saved.path).toMatch(/unavailable\.pdf$/)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live.skipIf(process.platform !== "darwin")(
    "extracts text from a real DOCX fixture with textutil on macOS",
    () =>
      Effect.gen(function*() {
        const result = yield* Attachment.read(
          part({
            filename: "lease.docx",
            mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          }),
          yield* loadFixture("sample.docx"),
          Option.none()
        )

        expect(result.text).toContain("Lease & Terms")
        expect(result.text).toContain("Rent: $2,000/month")
        expect(result.path).toBeUndefined()
      }).pipe(Effect.provide(NodeServices.layer))
  )

  it.live("saves binary and image attachments to sanitized temp files with mime-based extensions", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const pngBytes = yield* loadFixture("sample.png")

      const traversal = yield* Attachment.read(
        part({ id: "2", filename: "../../receipt.png", mimeType: "image/png" }),
        pngBytes,
        Option.none()
      )

      yield* cleanupTemp(traversal.path)

      expect(traversal.text).toBeUndefined()
      expect(traversal.path).toMatch(/\/receipt\.png$/)
      expect(Uint8Array.from(yield* fs.readFile(traversal.path ?? ""))).toEqual(pngBytes)

      const unnamed = yield* Attachment.read(
        part({ id: "0.1", mimeType: "image/jpeg" }),
        new Uint8Array([0xff, 0xd8, 0xff]),
        Option.none()
      )

      yield* cleanupTemp(unnamed.path)

      expect(unnamed.path).toMatch(/\/attachment-0\.1\.jpg$/)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("truncates oversized text inline and writes the complete text to a temp file", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const huge = `${"x".repeat(120_000)}END`

      const result = yield* Attachment.read(
        part({ filename: "dump.txt", mimeType: "text/plain" }),
        new TextEncoder().encode(huge),
        Option.none()
      )

      yield* cleanupTemp(result.path)

      expect(result.truncated).toBe(true)
      expect(result.text?.length).toBeLessThan(huge.length)
      expect(result.path).toMatch(/\/dump\.txt$/)
      expect(yield* fs.readFileString(result.path ?? "")).toBe(huge)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("writes raw bytes to --out when given a file path or an existing directory", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* fs.makeTempDirectoryScoped()
      const raw = yield* loadFixture("sample.png")

      const nested = Paths.File.make(path.join(root, "sub", "saved.png"))

      const toFile = yield* Attachment.read(
        part({ filename: "orig.png", mimeType: "image/png" }),
        raw,
        Option.some(nested)
      )

      expect(toFile.path).toBe(nested)
      expect(toFile.text).toBeUndefined()
      expect(Uint8Array.from(yield* fs.readFile(nested))).toEqual(raw)

      const toDir = yield* Attachment.read(
        part({ filename: "report.pdf", mimeType: "application/pdf" }),
        raw,
        Option.some(Paths.File.make(root))
      )

      expect(toDir.path).toBe(path.join(root, "report.pdf"))
      expect(Uint8Array.from(yield* fs.readFile(toDir.path ?? ""))).toEqual(raw)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})
