import * as Redaction from "@eld/sdk/Redaction"
import { Result, Schema } from "effect"

export const Entry = Schema.TaggedUnion({
  File: {},
  Directory: {},
  Models: {},
  Mcp: {}
}).annotate({ identifier: "PiConfigEntry" })

type Entry = typeof Entry.Type

export const entries = {
  "APPEND_SYSTEM.md": Entry.cases.File.make({}),
  "SYSTEM.md": Entry.cases.File.make({}),
  "settings.json": Entry.cases.File.make({}),
  "keybindings.json": Entry.cases.File.make({}),
  "models.json": Entry.cases.Models.make({}),
  "mcp.json": Entry.cases.Mcp.make({}),
  extensions: Entry.cases.Directory.make({}),
  skills: Entry.cases.Directory.make({}),
  prompts: Entry.cases.Directory.make({}),
  themes: Entry.cases.Directory.make({})
} satisfies Readonly<Record<string, Entry>>

const SKIPPED_IN_DIRECTORIES = new Set([".git", "node_modules", ".DS_Store"])

export const isSkippedInDirectory = (name: string): boolean => SKIPPED_IN_DIRECTORIES.has(name)

const REFERENCE =
  /^(?:!\s*\S.*|(?:(?:Bearer|Basic|Token|ApiKey)\s+)?\$(?:[A-Za-z_][A-Za-z0-9_]*|\{[A-Za-z_][A-Za-z0-9_]*\}))$/i

const ConfigRef = Schema.String.check(Schema.isPattern(REFERENCE)).pipe(Schema.brand("PiConfigRef"))

const SecretValue = Schema.String.pipe(Schema.brand("PiSecretValue"))

const Value = Schema.Union([ConfigRef, Schema.RedactedFromValue(SecretValue)])

const HeaderName = Schema.String.pipe(Schema.brand("PiHeaderName"))

const EnvName = Schema.String.pipe(Schema.brand("PiEnvName"))

const ProviderName = Schema.String.pipe(Schema.brand("PiProviderName"))

const ModelId = Schema.String.pipe(Schema.brand("PiModelId"))

const ServerName = Schema.String.pipe(Schema.brand("PiMcpServerName"))

const Headers = Schema.Record(HeaderName, Value)

const WithHeaders = Schema.Struct({
  headers: Schema.optionalKey(Headers)
})

const Provider = Schema.Struct({
  apiKey: Schema.optionalKey(Value),
  headers: Schema.optionalKey(Headers),
  models: Schema.optionalKey(Schema.Array(WithHeaders)),
  modelOverrides: Schema.optionalKey(Schema.Record(ModelId, WithHeaders))
})

const ModelsConfig = Schema.Struct({
  providers: Schema.optionalKey(Schema.Record(ProviderName, Provider))
}).annotate({ identifier: "PiModelsConfig" })

const McpOAuth = Schema.Struct({
  clientSecret: Schema.optionalKey(Value)
})

const McpServer = Schema.Struct({
  headers: Schema.optionalKey(Headers),
  env: Schema.optionalKey(Schema.Record(EnvName, Value)),
  oauth: Schema.optionalKey(McpOAuth)
})

const McpConfig = Schema.Struct({
  mcpServers: Schema.optionalKey(Schema.Record(ServerName, McpServer))
}).annotate({ identifier: "PiMcpConfig" })

const decodeModels = Schema.decodeUnknownResult(ModelsConfig)

const decodeMcp = Schema.decodeUnknownResult(McpConfig)

const redactWith = <A>(
  decode: (input: Schema.Json) => Result.Result<A, Schema.SchemaError>,
  raw: Schema.Json
): Result.Result<Schema.Json, string> =>
  Result.map(
    Result.mapError(
      decode(raw),
      () => "unexpected shape; fix it so backups can redact secrets safely"
    ),
    (decoded) => Redaction.redact(raw, decoded)
  )

export const redactModels = (raw: Schema.Json): Result.Result<Schema.Json, string> => redactWith(decodeModels, raw)

export const redactMcp = (raw: Schema.Json): Result.Result<Schema.Json, string> => redactWith(decodeMcp, raw)
