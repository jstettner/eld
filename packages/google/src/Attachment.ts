import { Effect, FileSystem, Match, Option, Path, Schema, Stream, Struct } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import * as FileError from "eld/FileError"
import * as Paths from "eld/Paths"
import * as Mail from "./Mail/Mail.ts"
import * as Wire from "./Wire.ts"

const Kind = Schema.Literals(["text", "pdf", "document", "binary"])

type Kind = typeof Kind.Type

const Text = Schema.String.pipe(Schema.brand("AttachmentText"))

type Text = typeof Text.Type

const Pages = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(Schema.brand("PdfPages"))

type Pages = typeof Pages.Type

const PageCount = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand("PdfPageCount"))

const Truncated = Schema.Boolean.pipe(Schema.brand("AttachmentTruncated"))

const SafeFilename = Schema.NonEmptyString.pipe(Schema.brand("AttachmentFilename"))

type SafeFilename = typeof SafeFilename.Type

const CharLimit = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(Schema.brand("AttachmentCharLimit"))

type CharLimit = typeof CharLimit.Type

export const Read = Mail.Attachment.mapFields(
  Struct.assign({
    text: Schema.optional(Text),
    pages: Schema.optional(Pages),
    truncated: Schema.optional(Truncated),
    path: Schema.optional(Paths.File)
  })
).annotate({ identifier: "AttachmentRead" })

export type Read = typeof Read.Type

const Extracted = Schema.TaggedUnion({
  Text: { text: Text, pages: Schema.optional(Pages) },
  Binary: { pages: Schema.optional(Pages) }
}).annotate({ identifier: "AttachmentExtracted" })

type Extracted = typeof Extracted.Type

const DEFAULT_TEXT_LIMIT = CharLimit.make(100_000)

const GENERIC_MIMES = new Set(["", "application/octet-stream", "binary/octet-stream"])

const TEXT_MIMES = new Set(["application/json", "application/xml", "application/ics", "message/rfc822"])

const DOCUMENT_EXTENSIONS = new Map<string, string>([
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".docx"],
  ["application/msword", ".doc"],
  ["application/rtf", ".rtf"],
  ["text/rtf", ".rtf"],
  ["application/vnd.oasis.opendocument.text", ".odt"]
])

const DOCUMENT_SUFFIXES = new Set(DOCUMENT_EXTENSIONS.values())

const FALLBACK_EXTENSIONS = new Map<string, string>([
  ["application/pdf", ".pdf"],
  ["image/png", ".png"],
  ["image/jpeg", ".jpg"],
  ["image/gif", ".gif"],
  ["image/webp", ".webp"],
  ["image/bmp", ".bmp"],
  ["image/heic", ".heic"],
  ["image/heif", ".heif"],
  ["image/tiff", ".tiff"],
  ["text/plain", ".txt"],
  ["text/csv", ".csv"],
  ["text/calendar", ".ics"],
  ["text/html", ".html"],
  ...DOCUMENT_EXTENSIONS
])

const baseMime = (mimeType: Wire.MimeType): string => (mimeType.split(";")[0] ?? "").trim().toLowerCase()

const extensionOf = (filename: Option.Option<Wire.Filename>): string =>
  Option.match(filename, {
    onNone: () => "",
    onSome: (name) => {
      const dot = name.lastIndexOf(".")

      return dot > 0 ? name.slice(dot).toLowerCase() : ""
    }
  })

const looksLikeUtf8Text = (bytes: Uint8Array): boolean => {
  if (bytes.byteLength === 0) return false

  for (const byte of bytes) {
    if (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0c && byte !== 0x0d) return false
  }

  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes)

    return true
  } catch {
    return false
  }
}

const documentExtension = (mimeType: Wire.MimeType, filename: Option.Option<Wire.Filename>): Option.Option<string> => {
  const mime = baseMime(mimeType)
  const fromMime = DOCUMENT_EXTENSIONS.get(mime)

  if (fromMime !== undefined) return Option.some(fromMime)

  const ext = extensionOf(filename)

  return GENERIC_MIMES.has(mime) && DOCUMENT_SUFFIXES.has(ext) ? Option.some(ext) : Option.none()
}

const kindOf = (mimeType: Wire.MimeType, filename: Option.Option<Wire.Filename>, bytes: Uint8Array): Kind => {
  const mime = baseMime(mimeType)

  if (mime === "application/pdf") return "pdf"

  if (Option.isSome(documentExtension(mimeType, filename))) return "document"

  if (mime.startsWith("text/") || TEXT_MIMES.has(mime) || mime.endsWith("+json") || mime.endsWith("+xml")) {
    return "text"
  }

  if (GENERIC_MIMES.has(mime)) {
    if (extensionOf(filename) === ".pdf") return "pdf"

    if (looksLikeUtf8Text(bytes)) return "text"
  }

  return "binary"
}

const stripControl = (value: string): string =>
  Array.from(value)
    .filter((char) => {
      const code = char.charCodeAt(0)

      return code >= 0x20 && code !== 0x7f
    })
    .join("")

const safeFilename = (
  id: Wire.PartId,
  filename: Option.Option<Wire.Filename>,
  mimeType: Wire.MimeType
): SafeFilename => {
  const cleaned = Option.match(filename, {
    onNone: () => "",
    onSome: (name) => {
      const segment = name.split(/[/\\]/).at(-1) ?? ""

      return stripControl(segment).replace(/^\.+/, "").trim()
    }
  })

  if (cleaned !== "") return SafeFilename.make(cleaned)

  const safeId = id.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "0"
  const ext = FALLBACK_EXTENSIONS.get(baseMime(mimeType)) ?? ""

  return SafeFilename.make(`attachment-${safeId}${ext}`)
}

const decodeText = (bytes: Uint8Array, charset: Option.Option<Mail.Charset>): Text => {
  const label = Option.getOrElse(charset, () => "utf-8")

  try {
    return Text.make(new TextDecoder(label, { fatal: false }).decode(bytes))
  } catch {
    return Text.make(new TextDecoder("utf-8", { fatal: false }).decode(bytes))
  }
}

const PdfKitOutput = Schema.fromJsonString(
  Schema.Struct({
    totalPages: PageCount,
    text: Schema.Array(Text)
  })
)

const decodePdfKit = Schema.decodeUnknownOption(PdfKitOutput)

const PDFKIT_SCRIPT = [
  "ObjC.import('PDFKit');",
  "function run(argv) {",
  "  const url = $.NSURL.fileURLWithPath(argv[0]);",
  "  const doc = $.PDFDocument.alloc.initWithURL(url);",
  "  if (!doc || doc.isNil() || doc.isLocked) return '';",
  "  const count = Number(doc.pageCount);",
  "  const text = [];",
  "  for (let i = 0; i < count; i++) {",
  "    const page = doc.pageAtIndex(i);",
  "    const value = page && !page.isNil() ? ObjC.unwrap(page.string) : '';",
  "    text.push(value || '');",
  "  }",
  "  return JSON.stringify({ totalPages: count, text });",
  "}"
].join("\n")

const runExtractor = Effect.fn("Attachment.runExtractor")(
  function*(command: string, args: ReadonlyArray<string>) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const handle = yield* spawner.spawn(ChildProcess.make(command, args, { stderr: "ignore" }))

    const [stdout, exitCode] = yield* Effect.all(
      [handle.stdout.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
      { concurrency: "unbounded" }
    )

    return exitCode === 0 ? Option.some(stdout) : Option.none<string>()
  },
  (effect) =>
    effect.pipe(
      Effect.scoped,
      Effect.timeoutOption("30 seconds"),
      Effect.map(Option.flatten),
      Effect.orElseSucceed(() => Option.none<string>())
    )
)

const fromPages = (totalPages: number, rawPages: ReadonlyArray<string>): Extracted => {
  const pages = totalPages >= 1 ? Pages.make(totalPages) : undefined

  const joined = rawPages.flatMap((page) => {
    const trimmed = page.trim()

    return trimmed === "" ? [] : [trimmed]
  }).join("\n\n")

  return joined === ""
    ? Extracted.cases.Binary.make({ pages })
    : Extracted.cases.Text.make({ text: Text.make(joined), pages })
}

const parsePdfToText = (stdout: string): Extracted => {
  const split = stdout.split("\f")
  const rawPages = split.length > 1 && split.at(-1)?.trim() === "" ? split.slice(0, -1) : split

  return fromPages(rawPages.length, rawPages)
}

const extractPdfDarwin = Effect.fn("Attachment.extractPdfDarwin")(function*(file: Paths.File) {
  const stdout = yield* runExtractor("/usr/bin/osascript", ["-l", "JavaScript", "-e", PDFKIT_SCRIPT, file])

  return Option.flatMap(
    stdout,
    (output) => Option.map(decodePdfKit(output.trim()), (parsed) => fromPages(parsed.totalPages, parsed.text))
  )
})

const extractPdfToText = Effect.fn("Attachment.extractPdfToText")(function*(file: Paths.File) {
  const stdout = yield* runExtractor("pdftotext", ["-enc", "UTF-8", file, "-"])

  return Option.map(stdout, parsePdfToText)
})

const withTempInput = Effect.fn("Attachment.withTempInput")(
  function*(
    bytes: Uint8Array,
    suffix: string,
    use: (file: Paths.File) => Effect.Effect<Extracted, never, ChildProcessSpawner.ChildProcessSpawner>
  ) {
    const fs = yield* FileSystem.FileSystem

    const temp = yield* fs.makeTempFileScoped({ prefix: "eld-google-", suffix }).pipe(
      Effect.tap((file) => fs.writeFile(file, bytes, { mode: 0o600 })),
      Effect.map(Paths.File.make),
      Effect.option
    )

    return Option.isSome(temp) ? yield* use(temp.value) : Extracted.cases.Binary.make({})
  },
  Effect.scoped
)

const extractPdf = (bytes: Uint8Array) =>
  withTempInput(
    bytes,
    ".pdf",
    Effect.fn("Attachment.extractPdf")(function*(file: Paths.File) {
      if (process.platform === "darwin") {
        const viaKit = yield* extractPdfDarwin(file)

        if (Option.isSome(viaKit)) return viaKit.value
      }

      const viaPoppler = yield* extractPdfToText(file)

      return Option.getOrElse(viaPoppler, () => Extracted.cases.Binary.make({}))
    })
  )

const extractDocument = (bytes: Uint8Array, suffix: string) =>
  withTempInput(
    bytes,
    suffix,
    Effect.fn("Attachment.extractDocument")(function*(file: Paths.File) {
      if (process.platform !== "darwin") return Extracted.cases.Binary.make({})

      const stdout = yield* runExtractor("/usr/bin/textutil", ["-convert", "txt", "-stdout", file])
      const trimmed = Option.getOrElse(stdout, () => "").trim()

      return trimmed === ""
        ? Extracted.cases.Binary.make({})
        : Extracted.cases.Text.make({ text: Text.make(trimmed) })
    })
  )

const extract = (
  kind: Kind,
  bytes: Uint8Array,
  mimeType: Wire.MimeType,
  filename: Option.Option<Wire.Filename>,
  charset: Option.Option<Mail.Charset>
): Effect.Effect<Extracted, never, FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner> =>
  Match.value(kind).pipe(
    Match.when("text", () => Effect.succeed(Extracted.cases.Text.make({ text: decodeText(bytes, charset) }))),
    Match.when("pdf", () => extractPdf(bytes)),
    Match.when(
      "document",
      () => extractDocument(bytes, Option.getOrElse(documentExtension(mimeType, filename), () => ".docx"))
    ),
    Match.when("binary", () => Effect.succeed(Extracted.cases.Binary.make({}))),
    Match.exhaustive
  )

const clip = (text: Text, limit: CharLimit = DEFAULT_TEXT_LIMIT) =>
  text.length <= limit
    ? { text, truncated: false }
    : { text: Text.make(text.slice(0, limit)), truncated: true }

const writeBytes = Effect.fn("Attachment.writeBytes")(function*(target: Paths.File, bytes: Uint8Array) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dir = path.dirname(target)

  yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 }).pipe(Effect.mapError(FileError.unwritable(dir)))
  yield* fs.writeFile(target, bytes, { mode: 0o600 }).pipe(Effect.mapError(FileError.unwritable(target)))

  return target
})

const saveTo = Effect.fn("Attachment.saveTo")(function*(
  target: Paths.File,
  filename: SafeFilename,
  bytes: Uint8Array
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  const isDirectory = yield* fs.stat(target).pipe(
    Effect.map((info) => info.type === "Directory"),
    Effect.orElseSucceed(() => false)
  )

  const file = isDirectory ? Paths.File.make(path.join(target, filename)) : target

  return yield* writeBytes(file, bytes)
})

const saveTemp = Effect.fn("Attachment.saveTemp")(function*(filename: SafeFilename, bytes: Uint8Array) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  const dir = yield* fs.makeTempDirectory({ prefix: "eld-google-" }).pipe(
    Effect.mapError(FileError.unwritable(filename))
  )

  return yield* writeBytes(Paths.File.make(path.join(dir, filename)), bytes)
})

const textFilename = (name: SafeFilename, kind: Kind): SafeFilename =>
  kind === "text" ? name : SafeFilename.make(`${name}.txt`)

export const read = Effect.fn("Attachment.read")(function*(
  part: Mail.AttachmentPart,
  bytes: Uint8Array,
  out: Option.Option<Paths.File>
) {
  const attachment: Mail.Attachment = { ...part.attachment, size: Wire.ByteSize.make(bytes.byteLength) }
  const filename = safeFilename(attachment.id, Option.fromNullishOr(attachment.filename), attachment.mimeType)

  if (Option.isSome(out)) {
    const saved = yield* saveTo(out.value, filename, bytes)
    const result: Read = { ...attachment, path: saved }

    return result
  }

  const kind = kindOf(attachment.mimeType, Option.fromNullishOr(attachment.filename), bytes)

  const extracted = yield* extract(
    kind,
    bytes,
    attachment.mimeType,
    Option.fromNullishOr(attachment.filename),
    Option.fromNullishOr(part.charset)
  )

  return yield* Extracted.match(extracted, {
    Text: Effect.fn(function*({ text, pages }) {
      const clipped = clip(text)

      if (!clipped.truncated) {
        const result: Read = { ...attachment, pages, text: clipped.text }

        return result
      }

      const content = kind === "text" ? bytes : new TextEncoder().encode(text)
      const saved = yield* saveTemp(textFilename(filename, kind), content)

      const result: Read = {
        ...attachment,
        pages,
        text: clipped.text,
        truncated: Truncated.make(true),
        path: saved
      }

      return result
    }),
    Binary: Effect.fn(function*({ pages }) {
      const saved = yield* saveTemp(filename, bytes)
      const result: Read = { ...attachment, pages, path: saved }

      return result
    })
  })
})
