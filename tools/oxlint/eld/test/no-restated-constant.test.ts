import { join } from "node:path"
import { noRestatedConstantRule } from "../rules/no-restated-constant.ts"
import { fixtureRepo } from "./fixtureRepo.ts"
import { tester } from "./RuleTester.ts"

const root = fixtureRepo({
  "packages/core/src/Route/Route.ts": [
    "/** The sentinel. */",
    "export const SENTINEL_MODEL = \"eld/auto\"",
    "export const ROUTE_HEADER: string = 'x-eld-route'",
    "export const INDEX = \"org\" satisfies keyof RequestEvent",
    "export const BLOB_BYTES_LIMIT = 16 * 1024",
    "export const NAME_MAX_LENGTH = 32",
    "export const TIMEOUT_MS = 30_000 as const",
    "export const KEY = `eld-stack`",
    "export const DERIVED = `${SENTINEL_MODEL}:`",
    "export const JOINED = \"ab\" + \"cdefgh\"",
    "const PRIVATE_VALUE = \"not-exported\""
  ].join("\n"),
  "packages/core/src/Model/index.ts": "export const CATALOG = \"catalog.json\"\n",
  "packages/server/src/Stage.ts": "export const STACK = \"eld-stack\"\nexport const OWNER = \"eld\"\n",
  "packages/server/src/test/Fixture.ts": "export const FIXTURE = \"fixture-value\"\n"
})

const test = join(root, "packages/core/test/Route/Route.test.ts")

const restatedInput = (constants: string) => ({ messageId: "restatedInput", data: { constants } })

const restatedExpectation = (constants: string) => ({ messageId: "restatedExpectation", data: { constants } })

const sentinel = "Route.SENTINEL_MODEL (packages/core/src/Route/Route.ts)"

tester.run("no-restated-constant", noRestatedConstantRule, {
  valid: [
    { filename: test, code: "expect(Route.SENTINEL_MODEL).toBe(model)" },
    { filename: test, code: "const fixture = { index: \"org\", length: 32 }" },
    { filename: test, code: "const values = [\"eld/auto:\", \"abcdefgh\", \"not-exported\"]" },
    { filename: test, code: "const values = [\"16384\", 30]" },
    { filename: test, code: "import { x } from \"eld/auto\"\nexport { y } from \"eld/auto\"" },
    { filename: test, code: "type T = typeof import(\"eld/auto\")" },
    { filename: test, code: "const owner = \"eld\"" },
    { filename: join(root, "packages/core/src/Route/Route.ts"), code: "const again = \"eld/auto\"" },
    { filename: join(root, "packages/server/src/test/Fixture.ts"), code: "export const FIXTURE = \"fixture-value\"" }
  ],
  invalid: [
    {
      filename: test,
      code: "const body = { model: \"eld/auto\" }",
      errors: [restatedInput(sentinel)]
    },
    {
      filename: test,
      code: "const headers = { \"x-eld-route\": \"routed\" }",
      errors: [restatedInput("Route.ROUTE_HEADER (packages/core/src/Route/Route.ts)")]
    },
    {
      filename: test,
      code: "const sizes = [16384, 30000]",
      errors: [
        restatedInput("Route.BLOB_BYTES_LIMIT (packages/core/src/Route/Route.ts)"),
        restatedInput("Route.TIMEOUT_MS (packages/core/src/Route/Route.ts)")
      ]
    },
    {
      filename: test,
      code: "const stack = `eld-stack`",
      errors: [
        restatedInput("Route.KEY (packages/core/src/Route/Route.ts) or Stage.STACK (packages/server/src/Stage.ts)")
      ]
    },
    {
      filename: test,
      code: "const file = \"catalog.json\"",
      errors: [restatedInput("Model.CATALOG (packages/core/src/Model/index.ts)")]
    },
    {
      filename: join(root, "packages/core/src/Route/Route.test.ts"),
      code: "export const expected = \"eld/auto\"",
      errors: [restatedInput(sentinel)]
    },
    { filename: test, code: "expect(Route.resolve(\"eld/auto\")).toBe(routed)", errors: [restatedInput(sentinel)] },
    { filename: test, code: "expect(Route.resolve(x)).toBe(\"eld/auto\")", errors: [restatedExpectation(sentinel)] },
    {
      filename: test,
      code: "expect(headers).not.toHaveProperty(\"x-eld-route\")",
      errors: [restatedExpectation("Route.ROUTE_HEADER (packages/core/src/Route/Route.ts)")]
    },
    {
      filename: test,
      code: "await expect(resolve(x)).resolves.toEqual({ models: [\"eld/auto\"] })",
      errors: [restatedExpectation(sentinel)]
    },
    {
      filename: test,
      code: "expect(list).toContainEqual(expect.objectContaining({ model: \"eld/auto\" }))",
      errors: [restatedExpectation(sentinel)]
    }
  ]
})
