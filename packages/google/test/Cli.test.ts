import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Console, DateTime, Effect, FileSystem, Layer, Match, Path } from "effect"
import { Command } from "effect/cli"
import { google as cli } from "../src/Cli.ts"
import { account, type Answer, fakeGoogle, google, signedIn, token } from "./fake.ts"

const runCli = (answer: Answer, args: ReadonlyArray<string>) =>
  Effect.gen(function*() {
    const fake = yield* fakeGoogle((seen) => (seen.path === "/token" ? token : answer(seen)))
    const home = yield* account(signedIn)
    const lines: Array<string> = []

    const capture = Layer.succeed(Console.Console, {
      ...console,
      log: (...parts: ReadonlyArray<string>) => lines.push(parts.join(" "))
    })

    const env = google(fake.url, home).pipe(
      Layer.provideMerge(DateTime.layerCurrentZoneLocal),
      Layer.provideMerge(capture)
    )

    yield* Command.runWith(cli, { version: "0.0.0", renderErrors: false })(args).pipe(Effect.provide(env))

    return {
      seen: fake.seen.filter((each) => each.path !== "/token"),
      output: lines.join("\n")
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

const failCli = (answer: Answer, args: ReadonlyArray<string>) =>
  Effect.gen(function*() {
    const fake = yield* fakeGoogle((seen) => (seen.path === "/token" ? token : answer(seen)))
    const home = yield* account(signedIn)
    const env = google(fake.url, home).pipe(Layer.provideMerge(DateTime.layerCurrentZoneLocal))

    return yield* Command.runWith(cli, { version: "0.0.0", renderErrors: false })(args).pipe(
      Effect.provide(env),
      Effect.flip
    )
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

describe("Cli", () => {
  it.live("drops overlapping labels from removeLabelIds when mail label adds and removes the same label", () =>
    Effect.gen(function*() {
      const { output, seen } = yield* runCli(
        ({ path }) =>
          path === "/gmail/labels"
            ? {
              status: 200,
              body: {
                labels: [
                  { id: "Label_1", name: "Work" },
                  { id: "INBOX", name: "INBOX" },
                  { id: "Label_2", name: "Later" }
                ]
              }
            }
            : { status: 200, body: { id: "m1", threadId: "t1", labelIds: ["Label_1", "INBOX"] } },
        ["mail", "label", "m1", "--add", "Work,INBOX", "--remove", "inbox,Later"]
      )

      const modify = seen.find((each) => each.path === "/gmail/messages/m1/modify")

      expect(JSON.parse(modify?.body ?? "")).toEqual({
        addLabelIds: ["Label_1", "INBOX"],
        removeLabelIds: ["Label_2"]
      })
      expect(JSON.parse(output)).toEqual({ id: "m1", labels: ["Work", "INBOX"] })
    }))

  it.live("hints to pass --calendar when calendar get 404s on the default primary calendar", () =>
    Effect.gen(function*() {
      const error = yield* failCli(() => ({ status: 404, body: {} }), ["calendar", "get", "evt-1"])

      expect(error._tag).toBe("EventNotFound")
      expect(error.message).toContain("--calendar")
    }))

  it.live("keeps the standard error when calendar get 404s on an explicit calendar", () =>
    Effect.gen(function*() {
      const error = yield* failCli(
        () => ({ status: 404, body: {} }),
        ["calendar", "get", "evt-1", "--calendar", "rosa@example.com"]
      )

      expect(error._tag).toBe("GoogleError")
    }))

  it.live("keeps the standard error when calendar get fails with a non-404 status on primary", () =>
    Effect.gen(function*() {
      const error = yield* failCli(() => ({ status: 403, body: {} }), ["calendar", "get", "evt-1"])

      expect(error._tag).toBe("GoogleError")
    }))

  it.live("prints parsed attachments on mail get and reads external and inline attachments", () =>
    Effect.gen(function*() {
      const inlineData = Buffer.from("hello from inline", "utf8").toString("base64url")
      const externalData = Buffer.from("col1,col2\n1,2", "utf8").toString("base64url")

      const message = {
        id: "m1",
        threadId: "t1",
        payload: {
          partId: "",
          mimeType: "multipart/mixed",
          headers: [{ name: "Subject", value: "Files" }],
          parts: [
            {
              partId: "0",
              mimeType: "text/plain",
              body: { data: Buffer.from("See attached", "utf8").toString("base64url") }
            },
            {
              partId: "1",
              mimeType: "text/plain",
              filename: "note.txt",
              body: { size: 17, data: inlineData }
            },
            {
              partId: "2",
              mimeType: "text/csv",
              filename: "data.csv",
              body: { attachmentId: "att-2", size: 13 }
            }
          ]
        }
      }

      const answer: Answer = ({ path }) =>
        Match.value(path).pipe(
          Match.when("/gmail/labels", () => ({ status: 200, body: { labels: [] } })),
          Match.when("/gmail/messages/m1/attachments/att-2", () => ({
            status: 200,
            body: { size: 13, data: externalData }
          })),
          Match.orElse(() => ({ status: 200, body: message }))
        )

      const got = yield* runCli(answer, ["mail", "get", "m1"])

      expect(JSON.parse(got.output).attachments).toEqual([
        { id: "1", filename: "note.txt", mimeType: "text/plain", size: 17, inline: false },
        { id: "2", filename: "data.csv", mimeType: "text/csv", size: 13, inline: false }
      ])

      const inline = yield* runCli(answer, ["mail", "attachment", "m1", "1"])

      expect(JSON.parse(inline.output)).toEqual({
        id: "1",
        filename: "note.txt",
        mimeType: "text/plain",
        size: 17,
        inline: false,
        text: "hello from inline"
      })
      expect(inline.seen.some((each) => each.path.includes("/attachments/"))).toBe(false)

      const external = yield* runCli(answer, ["mail", "attachment", "m1", "2"])

      expect(JSON.parse(external.output)).toEqual({
        id: "2",
        filename: "data.csv",
        mimeType: "text/csv",
        size: 13,
        inline: false,
        text: "col1,col2\n1,2"
      })
      expect(external.seen.some((each) => each.path === "/gmail/messages/m1/attachments/att-2")).toBe(true)
    }))

  it.live("saves raw attachment bytes to --out when given", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dir = yield* fs.makeTempDirectoryScoped()
      const dest = path.join(dir, "saved.bin")
      const raw = new Uint8Array([0x01, 0x02, 0x03, 0x04])

      const answer: Answer = ({ path: reqPath }) =>
        reqPath === "/gmail/messages/m1/attachments/att-1"
          ? { status: 200, body: { size: 4, data: Buffer.from(raw).toString("base64url") } }
          : {
            status: 200,
            body: {
              id: "m1",
              threadId: "t1",
              payload: {
                partId: "",
                mimeType: "multipart/mixed",
                parts: [
                  {
                    partId: "1",
                    mimeType: "application/octet-stream",
                    filename: "blob.bin",
                    body: { attachmentId: "att-1", size: 4 }
                  }
                ]
              }
            }
          }

      const saved = yield* runCli(answer, ["mail", "attachment", "m1", "1", "--out", dest])

      expect(JSON.parse(saved.output)).toEqual({
        id: "1",
        filename: "blob.bin",
        mimeType: "application/octet-stream",
        size: 4,
        inline: false,
        path: dest
      })
      expect(Uint8Array.from(yield* fs.readFile(dest))).toEqual(raw)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("reports available attachment ids when mail attachment asks for an unknown part", () =>
    Effect.gen(function*() {
      const withPart = yield* failCli(
        () => ({
          status: 200,
          body: {
            id: "m1",
            threadId: "t1",
            payload: {
              mimeType: "multipart/mixed",
              parts: [
                {
                  partId: "1",
                  mimeType: "application/pdf",
                  filename: "a.pdf",
                  body: { attachmentId: "att-1", size: 10 }
                }
              ]
            }
          }
        }),
        ["mail", "attachment", "m1", "9"]
      )

      expect(withPart._tag).toBe("AttachmentNotFound")
      expect(withPart.message).toContain("available: 1")

      const withoutParts = yield* failCli(
        () => ({ status: 200, body: { id: "m2", threadId: "t2", payload: { mimeType: "text/plain" } } }),
        ["mail", "attachment", "m2", "1"]
      )

      expect(withoutParts._tag).toBe("AttachmentNotFound")
      expect(withoutParts.message).toContain("no attachments")
    }))
})
