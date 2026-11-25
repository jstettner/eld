import { preferSqlSchemaRule } from "../rules/prefer-sql-schema.ts"
import { tester } from "./RuleTester.ts"

const source = "/repo/packages/core/src/Taskset/Taskset.ts"

const imports = "import { Effect, Schema } from \"effect\"\nimport { SqlSchema } from \"effect/sql\"\n"

const handDecodedRows = [{ messageId: "handDecodedRows" }]

tester.run("prefer-sql-schema", preferSqlSchemaRule, {
  valid: [
    {
      filename: source,
      code:
        `${imports}export const all = SqlSchema.findAll({ Request: Schema.Void, Result: Row, execute: () => sql\`SELECT 1\` })`
    },
    { filename: source, code: `${imports}export const put = sql\`INSERT INTO t VALUES (1)\`.pipe(Effect.mapError(f))` },
    { filename: source, code: `${imports}export const parsed = Schema.decodeUnknownEffect(S)(body)` },
    { filename: source, code: `${imports}export const all = sql\`SELECT 1\`.pipe(Schema.decode(Rows))` },
    { filename: source, code: `${imports}export const all = sql\`SELECT 1\`.pipe(Schema.decodeTo(Rows))` },
    {
      filename: source,
      code:
        `${imports}export const f = Effect.gen(function*() {\n  const body = yield* request.json\n  return yield* Schema.decodeUnknownEffect(S)(body)\n})`
    },
    {
      filename: "/repo/packages/core/test/Taskset/Taskset.test.ts",
      code:
        `${imports}export const all = sql\`SELECT 1\`.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Row))))`
    }
  ],
  invalid: [
    {
      filename: source,
      code:
        `${imports}export const all = sql\`SELECT 1\`.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Row))))`,
      errors: handDecodedRows
    },
    {
      filename: source,
      code:
        `${imports}const rowsOf = (r) => Schema.decodeUnknownEffect(Schema.Array(r))\nexport const all = sql\`SELECT 1\`.pipe(Effect.flatMap(rowsOf(Row)))`,
      errors: handDecodedRows
    },
    {
      filename: source,
      code:
        `${imports}const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row))\nexport const all = sql\`SELECT 1\`.pipe(Effect.mapError(f), Effect.flatMap((raw) => decodeRows(raw)))`,
      errors: handDecodedRows
    },
    {
      filename: source,
      code:
        `${imports}export const all = Effect.gen(function*() {\n  const rows = yield* sql\`SELECT 1\`\n  return yield* Schema.decodeUnknownEffect(Schema.Array(Row))(rows)\n})`,
      errors: handDecodedRows
    },
    {
      filename: source,
      code:
        `${imports}const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row))\nexport const all = Effect.gen(function*() {\n  const rows = yield* sql\`SELECT 1\`.pipe(Effect.mapError(f))\n  return yield* decodeRows(rows)\n})`,
      errors: handDecodedRows
    }
  ]
})
