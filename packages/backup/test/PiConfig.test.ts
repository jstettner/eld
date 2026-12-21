import { describe, expect, it } from "@effect/vitest"
import { Result } from "effect"
import * as PiConfig from "../src/PiConfig.ts"

describe("PiConfig.redactModels", () => {
  it("redacts literal api keys and headers while keeping env and command references", () => {
    const result = PiConfig.redactModels({
      providers: {
        custom: {
          baseUrl: "https://api.example.com/v1",
          apiKey: "sk-live-secret-key",
          headers: {
            Authorization: "Bearer sk-literal-header",
            "X-Ref": "${CUSTOM_HEADER}",
            "X-Bearer-Ref": "Bearer ${DOCS_TOKEN}",
            "X-Cmd": "!op read op://vault/header",
            "X-Mixed": "Bearer sk-mixed-${SUFFIX}",
            "X-Escaped-Dollar": "$$not-a-var",
            "X-Escaped-Bang": "$!not-a-cmd"
          },
          models: [
            {
              id: "model-a",
              headers: { "X-Model-Secret": "literal-model-secret", "X-Model-Env": "$MODEL_TOKEN" }
            },
            { id: "model-b" }
          ],
          modelOverrides: {
            "model-a": {
              contextWindow: 128000,
              headers: { "X-Override-Secret": "override-secret", "X-Override-Cmd": "!security find-generic-password" }
            }
          }
        },
        envBacked: {
          apiKey: "$OPENAI_API_KEY"
        },
        cmdBacked: {
          apiKey: "!op read op://vault/key"
        },
        bareBang: {
          apiKey: "!"
        }
      },
      extraFutureField: true
    })

    expect(result).toEqual(
      Result.succeed({
        providers: {
          custom: {
            baseUrl: "https://api.example.com/v1",
            apiKey: "<redacted>",
            headers: {
              Authorization: "<redacted>",
              "X-Ref": "${CUSTOM_HEADER}",
              "X-Bearer-Ref": "Bearer ${DOCS_TOKEN}",
              "X-Cmd": "!op read op://vault/header",
              "X-Mixed": "<redacted>",
              "X-Escaped-Dollar": "<redacted>",
              "X-Escaped-Bang": "<redacted>"
            },
            models: [
              {
                id: "model-a",
                headers: { "X-Model-Secret": "<redacted>", "X-Model-Env": "$MODEL_TOKEN" }
              },
              { id: "model-b" }
            ],
            modelOverrides: {
              "model-a": {
                contextWindow: 128000,
                headers: { "X-Override-Secret": "<redacted>", "X-Override-Cmd": "!security find-generic-password" }
              }
            }
          },
          envBacked: {
            apiKey: "$OPENAI_API_KEY"
          },
          cmdBacked: {
            apiKey: "!op read op://vault/key"
          },
          bareBang: {
            apiKey: "<redacted>"
          }
        },
        extraFutureField: true
      })
    )
  })

  it("fails closed without echoing secrets on unexpected structure", () => {
    const malformed = PiConfig.redactModels({ providers: { custom: { apiKey: 12345 } } })

    expect(Result.isFailure(malformed)).toBe(true)

    if (Result.isFailure(malformed)) expect(malformed.failure).not.toContain("12345")
  })
})

describe("PiConfig.redactMcp", () => {
  it("redacts literal headers, env values, and oauth clientSecret while keeping references", () => {
    const result = PiConfig.redactMcp({
      autoEnableCodemode: true,
      mcpServers: {
        docs: {
          url: "https://mcp.example.com",
          exposure: "codemode",
          headers: {
            Authorization: "Bearer literal-mcp-token",
            "X-From-Env": "Bearer ${DOCS_TOKEN}"
          },
          oauth: {
            clientId: "public-client-id",
            clientSecret: "literal-oauth-secret"
          }
        },
        stdio: {
          command: "npx",
          args: ["-y", "example-server"],
          env: {
            API_TOKEN: "literal-env-secret",
            INDIRECT_TOKEN: "${MY_TOKEN}",
            CMD_TOKEN: "!op read op://vault/mcp"
          }
        },
        oauthRef: {
          url: "https://oauth.example.com",
          oauth: {
            clientSecret: "$OAUTH_SECRET"
          }
        }
      }
    })

    expect(result).toEqual(
      Result.succeed({
        autoEnableCodemode: true,
        mcpServers: {
          docs: {
            url: "https://mcp.example.com",
            exposure: "codemode",
            headers: {
              Authorization: "<redacted>",
              "X-From-Env": "Bearer ${DOCS_TOKEN}"
            },
            oauth: {
              clientId: "public-client-id",
              clientSecret: "<redacted>"
            }
          },
          stdio: {
            command: "npx",
            args: ["-y", "example-server"],
            env: {
              API_TOKEN: "<redacted>",
              INDIRECT_TOKEN: "${MY_TOKEN}",
              CMD_TOKEN: "!op read op://vault/mcp"
            }
          },
          oauthRef: {
            url: "https://oauth.example.com",
            oauth: {
              clientSecret: "$OAUTH_SECRET"
            }
          }
        }
      })
    )
  })

  it("fails closed without echoing secrets on unexpected structure", () => {
    const malformed = PiConfig.redactMcp({ mcpServers: ["secret-xyz"] })

    expect(Result.isFailure(malformed)).toBe(true)

    if (Result.isFailure(malformed)) expect(malformed.failure).not.toContain("secret-xyz")
  })
})
