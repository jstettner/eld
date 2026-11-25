import { join } from "node:path"
import { noConstantPinRule } from "../rules/no-constant-pin.ts"
import { fixtureRepo } from "./fixtureRepo.ts"
import { tester } from "./RuleTester.ts"

const test = "/repo/packages/core/test/Route/Route.test.ts"

const root = fixtureRepo({
  "packages/inference/src/Upstream/OpenRouter.ts": "export const defaultBaseUrl = \"https://openrouter.ai/api/v1\"\n"
})

const imports = "import { Route } from \"@eld/core\"\n"

tester.run("no-constant-pin", noConstantPinRule, {
  valid: [
    { filename: test, code: `${imports}expect(subpath.SENTINEL_MODEL).toBe(Route.SENTINEL_MODEL)` },
    { filename: test, code: `${imports}expect(Route.resolve("x")).toBe("routed")` },
    { filename: test, code: `${imports}expect(Route.models.data).toEqual([])` },
    { filename: test, code: `${imports}expect(Route.SENTINEL_MODEL).toMatch(/\\//)` },
    { filename: test, code: `${imports}expect(response.status).toBe(501)` },
    { filename: "/repo/packages/core/src/Route/Route.ts", code: `${imports}expect(Route.SENTINEL_MODEL).toBe("x")` },
    {
      filename: join(root, "packages/inference/test/OpenRouter.test.ts"),
      code: "expect(Route.defaultBaseUrl).toBe(\"x\")"
    }
  ],
  invalid: [
    {
      filename: test,
      code: `${imports}expect(Route.SENTINEL_MODEL).toBe("eld/auto")`,
      errors: [{ messageId: "pinned", data: { constant: "Route.SENTINEL_MODEL" } }]
    },
    {
      filename: test,
      code: `${imports}expect(RequestEvent.BLOB_BYTES_LIMIT).toEqual(16 * 1024)`,
      errors: [{ messageId: "pinned", data: { constant: "RequestEvent.BLOB_BYTES_LIMIT" } }]
    },
    {
      filename: test,
      code: `${imports}expect(Stage.STAGING).toStrictEqual(\`staging\`)`,
      errors: [{ messageId: "pinned", data: { constant: "Stage.STAGING" } }]
    },
    {
      filename: join(root, "packages/inference/test/OpenRouter.test.ts"),
      code: "expect(OpenRouter.defaultBaseUrl).toBe(\"https://example.test\")",
      errors: [{ messageId: "pinned", data: { constant: "OpenRouter.defaultBaseUrl" } }]
    }
  ]
})
