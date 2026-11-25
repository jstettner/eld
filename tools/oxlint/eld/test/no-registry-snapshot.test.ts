import { noRegistrySnapshotRule } from "../rules/no-registry-snapshot.ts"
import { tester } from "./RuleTester.ts"

const test = "/repo/packages/inference/test/Upstream/Upstream.test.ts"

const imports = "import { Upstream } from \"@eld/inference\"\nimport { Record } from \"effect\"\n"

tester.run("no-registry-snapshot", noRegistrySnapshotRule, {
  valid: [
    {
      filename: test,
      code: `${imports}expect(Upstream.Upstream.literals).toEqual(Object.keys(Upstream.implementations))`
    },
    { filename: test, code: `${imports}const local = { a: 1 }\nexpect(Object.keys(local)).toEqual(["a"])` },
    { filename: test, code: `${imports}expect(Upstream.resolve("openrouter")).toEqual(["a"])` },
    { filename: test, code: `${imports}expect(Upstream.Upstream.literals).not.toContain("legacy")` },
    { filename: test, code: `${imports}expect(Upstream.implementations).toEqual([])` },
    {
      filename: "/repo/packages/inference/src/Upstream/Upstream.ts",
      code: `${imports}expect(Upstream.Upstream.literals).toEqual(["openrouter"])`
    }
  ],
  invalid: [
    {
      filename: test,
      code: `${imports}expect(Upstream.Upstream.literals).toEqual(["openrouter", "workers-ai"])`,
      errors: [{ messageId: "snapshot" }]
    },
    {
      filename: test,
      code: `${imports}expect(Object.keys(Upstream.implementations)).toStrictEqual(["openrouter"])`,
      errors: [{ messageId: "snapshot" }]
    },
    {
      filename: test,
      code: `${imports}expect(Record.keys(Upstream.implementations)).toHaveLength(2)`,
      errors: [{ messageId: "snapshot" }]
    },
    {
      filename: test,
      code: `${imports}expect(Upstream.Upstream.literals).toContain("openrouter")`,
      errors: [{ messageId: "snapshot" }]
    }
  ]
})
