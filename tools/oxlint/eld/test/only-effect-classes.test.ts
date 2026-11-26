import { onlyEffectClassesRule } from "../rules/only-effect-classes.ts"
import { tester } from "./RuleTester.ts"

const source = "/repo/packages/core/src/Chat/Chat.ts"

const imports = "import { Context, Schema } from \"effect\"\n"

tester.run("only-effect-classes", onlyEffectClassesRule, {
  valid: [
    {
      filename: source,
      code:
        `${imports}export class E extends Schema.TaggedError<E>()("E", { file: File }) {\n  override get message(): string {\n    return "x"\n  }\n}`
    },
    {
      filename: source,
      code: `${imports}export class S extends Context.Service<S, {}>()("S") {\n  static readonly layer = Layer.empty\n}`
    },
    { filename: source, code: `${imports}export class E extends Schema.TaggedError<E>()("E", {}) {}` },
    { filename: "/repo/packages/core/test/Chat.test.ts", code: "class Helper {}" },
    {
      filename: source,
      code:
        "import { CustomEditor } from \"@earendil-works/pi-coding-agent\"\nclass Prompt extends CustomEditor {\n  private typed = 0\n  override render() {\n    return []\n  }\n}"
    }
  ],
  invalid: [
    { filename: source, code: "export class Store {}", errors: [{ messageId: "class" }] },
    { filename: source, code: "export class Fault extends Error {}", errors: [{ messageId: "class" }] },
    {
      filename: source,
      code: "import { Base } from \"./Base.ts\"\nexport class Mine extends Base {}",
      errors: [{ messageId: "class" }]
    },
    {
      filename: source,
      code: "import { Effect } from \"effect\"\nexport class Mine extends Effect.Service {}",
      errors: [{ messageId: "class" }]
    },
    { filename: source, code: "export const S = class {}", errors: [{ messageId: "class" }] },
    {
      filename: source,
      code:
        `${imports}export class E extends Schema.TaggedError<E>()("E", {}) {\n  describe() {\n    return "x"\n  }\n}`,
      errors: [{ messageId: "member" }]
    },
    {
      filename: source,
      code: `${imports}export class E extends Schema.TaggedError<E>()("E", {}) {\n  count = 0\n}`,
      errors: [{ messageId: "member" }]
    },
    {
      filename: source,
      code: `${imports}export class S extends Context.Service<S, {}>()("S") {\n  static make() {\n    return 1\n  }\n}`,
      errors: [{ messageId: "member" }]
    }
  ]
})
