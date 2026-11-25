import { noConstantInExpectationRule } from "../rules/no-constant-in-expectation.ts"
import { tester } from "./RuleTester.ts"

const test = "/repo/packages/inference/test/Upstream/OpenRouter.test.ts"

const imports = "import { OpenRouter } from \"@eld/inference\"\nimport * as Route from \"@eld/core/Route/Route\"\n"

tester.run("no-constant-in-expectation", noConstantInExpectationRule, {
  valid: [
    {
      filename: test,
      code:
        `${imports}const subpath = await import("@eld/core/Route/Route")\nexpect(subpath.SENTINEL_MODEL).toBe(Route.SENTINEL_MODEL)`
    },
    {
      filename: test,
      code:
        `${imports}expect(Object.keys(OpenRouter.BLOB_MAX_LENGTH).toSorted()).toEqual([...OpenRouter.BLOBS].toSorted())`
    },
    { filename: test, code: `${imports}expect(Object.keys(Route.MAP)).toEqual([...Route.LIST])` },
    { filename: test, code: `${imports}expect(Record.values(Route.MAP.byName)).toContain(Route.DEFAULT)` },
    { filename: test, code: `${imports}expect(Route.MAP.size).toBe(Route.LIMIT)` },
    { filename: test, code: `${imports}expect([...Route.LIST].toSorted()).toEqual(Route.SORTED)` },
    { filename: test, code: `${imports}expect(response.model).toEqual(Route.models)` },
    { filename: test, code: `${imports}const local = { NAME: 1 }\nexpect(x).toBe(local.NAME)` },
    { filename: test, code: `${imports}expect(f(Route.SENTINEL_MODEL)).toBe("routed")` },
    { filename: test, code: `${imports}const body = { model: Route.SENTINEL_MODEL }\nexpect(send(body)).toBe(200)` },
    { filename: test, code: `${imports}expect(url).toMatch(OpenRouter.DEFAULT_BASE_URL)` },
    { filename: "/repo/packages/core/src/Route/Route.ts", code: `${imports}expect(x).toBe(Route.SENTINEL_MODEL)` }
  ],
  invalid: [
    {
      filename: test,
      code: `${imports}expect(Route.resolve(x)).toEqual({ k: Route.SENTINEL_MODEL })`,
      errors: [{ messageId: "circular", data: { constant: "Route.SENTINEL_MODEL" } }]
    },
    {
      filename: test,
      code: `${imports}expect(Route.responseHeaders(x)).not.toHaveProperty(Route.SESSION_HEADER)`,
      errors: [{ messageId: "circular", data: { constant: "Route.SESSION_HEADER" } }]
    },
    {
      filename: test,
      code: `${imports}expect(url).toBe(\`\${OpenRouter.DEFAULT_BASE_URL}/chat/completions\`)`,
      errors: [{ messageId: "circular", data: { constant: "OpenRouter.DEFAULT_BASE_URL" } }]
    },
    {
      filename: test,
      code: `${imports}expect(body).toMatchObject({ model: Route.SENTINEL_MODEL })`,
      errors: [{ messageId: "circular", data: { constant: "Route.SENTINEL_MODEL" } }]
    },
    {
      filename: test,
      code: `${imports}expect(headers).toEqual({ [OpenRouter.TITLE_HEADER]: "eld" })`,
      errors: [{ messageId: "circular", data: { constant: "OpenRouter.TITLE_HEADER" } }]
    },
    {
      filename: test,
      code: `${imports}expect(headers).not.toHaveProperty(OpenRouter.TITLE_HEADER)`,
      errors: [{ messageId: "circular", data: { constant: "OpenRouter.TITLE_HEADER" } }]
    },
    {
      filename: test,
      code: `${imports}expect(resolve("auto")).resolves.toBe(Route.SENTINEL_MODEL)`,
      errors: [{ messageId: "circular", data: { constant: "Route.SENTINEL_MODEL" } }]
    },
    {
      filename: test,
      code:
        `${imports}expect(list).toContainEqual(expect.objectContaining({ items: [...Route.MODELS, Route.SENTINEL_MODEL] }))`,
      errors: [
        { messageId: "circular", data: { constant: "Route.MODELS" } },
        { messageId: "circular", data: { constant: "Route.SENTINEL_MODEL" } }
      ]
    },
    {
      filename: test,
      code: `${imports}expect(Schema.encodeSync(S)(Route.value)).toEqual({ id: Route.NAME })`,
      errors: [{ messageId: "circular", data: { constant: "Route.NAME" } }]
    },
    {
      filename: test,
      code: `${imports}expect(Route.fn(Headers.empty)).toEqual({ via: Route.NAME })`,
      errors: [{ messageId: "circular", data: { constant: "Route.NAME" } }]
    },
    {
      filename: test,
      code: `${imports}expect(f(Route.SENTINEL_MODEL)).toBe(Route.SENTINEL_MODEL)`,
      errors: [{ messageId: "circular", data: { constant: "Route.SENTINEL_MODEL" } }]
    }
  ]
})
