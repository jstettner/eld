import { noUndefinedInSignaturesRule } from "../rules/no-undefined-in-signatures.ts"
import { tester } from "./RuleTester.ts"

const source = "/repo/packages/core/src/Chat/Chat.ts"

tester.run("no-undefined-in-signatures", noUndefinedInSignaturesRule, {
  valid: [
    { filename: source, code: "export const f = (to: Option.Option<string>): Option.Option<string> => to" },
    { filename: source, code: "export function f(x: string): void {}" },
    { filename: source, code: "export const f = (x: string) => x === \"\" ? undefined : x" },
    { filename: "/repo/packages/core/test/Chat.test.ts", code: "const f = (x?: string): string | undefined => x" },
    {
      filename: source,
      code:
        "class P extends Editor {\n  override handleMouse(event: Event): Result | undefined {\n    return undefined\n  }\n}"
    }
  ],
  invalid: [
    { filename: source, code: "export const f = (x?: string) => x", errors: [{ messageId: "optional" }] },
    { filename: source, code: "export const f = (x: string | undefined) => x", errors: [{ messageId: "parameter" }] },
    {
      filename: source,
      code: "export function f(x: string): string | undefined { return x }",
      errors: [{ messageId: "returns" }]
    },
    { filename: source, code: "export type F = (x?: number) => void", errors: [{ messageId: "optional" }] },
    {
      filename: source,
      code: "export interface S { get(key: string): string | undefined }",
      errors: [{ messageId: "returns" }]
    },
    {
      filename: source,
      code: "class P extends Editor {\n  handleMouse(event: Event): Result | undefined {\n    return undefined\n  }\n}",
      errors: [{ messageId: "returns" }]
    }
  ]
})
