import { noProvideRequestRule } from "../rules/no-provide-request.ts"
import { tester } from "./RuleTester.ts"

const source = "/repo/packages/core/src/Api/PlatformHandlers.ts"

tester.run("no-provide-request", noProvideRequestRule, {
  valid: [
    {
      filename: source,
      code: "import { HttpRouter } from \"effect/http\"\nexport const layer = HttpRouter.serve(routes)"
    },
    {
      filename: source,
      code: "import * as HttpRouter from \"./HttpRouter.ts\"\nexport const layer = HttpRouter.provideRequest(x)"
    },
    {
      filename: "/repo/packages/core/test/Api/PlatformHandlers.test.ts",
      code: "import { HttpRouter } from \"effect/http\"\nconst layer = HttpRouter.provideRequest(x)"
    }
  ],
  invalid: [
    {
      filename: source,
      code: "import { HttpRouter } from \"effect/http\"\nexport const layer = HttpRouter.provideRequest(x)",
      errors: [{ messageId: "provideRequest" }]
    },
    {
      filename: source,
      code: "import * as Router from \"effect/http/HttpRouter\"\nexport const layer = Router.provideRequest(x)",
      errors: [{ messageId: "provideRequest" }]
    },
    {
      filename: source,
      code: "import { provideRequest } from \"effect/http/HttpRouter\"\nexport const layer = provideRequest(x)",
      errors: [{ messageId: "provideRequest" }]
    }
  ]
})
