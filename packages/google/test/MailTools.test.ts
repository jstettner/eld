import { DefaultResourceLoader } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Match, Path, Predicate } from "effect"
import type { HttpClient } from "effect/http"
import * as Paths from "eld/Paths"
import type { Auth, Endpoints } from "../src/Auth.ts"
import mailExtension from "../src/mail.ts"
import * as Tools from "../src/Mail/Tools.ts"
import { account, type Answer, fakeGoogle, google, signedIn, token } from "./fake.ts"

type MailEnv = Auth | Endpoints | HttpClient.HttpClient | NodeServices.NodeServices

const withEnv = <A, E>(answer: Answer, effect: Effect.Effect<A, E, MailEnv>) =>
  Effect.gen(function*() {
    const fake = yield* fakeGoogle((seen) => (seen.path === "/token" ? token : answer(seen)))
    const home = yield* account(signedIn)
    const result = yield* effect.pipe(Effect.provide(google(fake.url, home)))

    return {
      result,
      seen: fake.seen.filter((each) => each.path !== "/token")
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))

describe("mail extension", () => {
  it.live("registers only Mail tools and disposes its runtime on session_shutdown", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const directory = yield* fs.makeTempDirectoryScoped()

      const loaded = yield* Effect.promise(async () => {
        const loader = new DefaultResourceLoader({
          cwd: directory,
          agentDir: directory,
          extensionFactories: [mailExtension],
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true
        })

        await loader.reload()

        const ext = loader.getExtensions().extensions[0]!
        const names = Array.from(ext.tools.keys()).toSorted()

        for (const handler of ext.handlers.get("session_shutdown") ?? []) await handler()

        return names
      })

      expect(loaded).toEqual([
        "mail_attachment",
        "mail_get",
        "mail_label",
        "mail_labels",
        "mail_reply",
        "mail_search",
        "mail_send",
        "mail_thread"
      ])
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
})

describe("Mail tools", () => {
  it.live("mail_search queries Gmail and returns message summaries with label names", () =>
    Effect.gen(function*() {
      const { result, seen } = yield* withEnv(
        ({ path }) =>
          Match.value(path).pipe(
            Match.when("/gmail/labels", () => ({
              status: 200,
              body: {
                labels: [
                  { id: "INBOX", name: "INBOX" },
                  { id: "UNREAD", name: "UNREAD" },
                  { id: "Label_2", name: "EA/Triaged" }
                ]
              }
            })),
            Match.when("/gmail/messages", () => ({ status: 200, body: { messages: [{ id: "m1", threadId: "t1" }] } })),
            Match.orElse(() => ({
              status: 200,
              body: {
                id: "m1",
                threadId: "t1",
                snippet: "See you Friday",
                labelIds: ["INBOX", "UNREAD", "Label_2"],
                payload: {
                  headers: [
                    { name: "From", value: "Alice <alice@x.com>" },
                    { name: "Subject", value: "Plans" }
                  ]
                }
              }
            }))
          ),
        Tools.search({ query: "in:inbox", max: 5 })
      )

      expect(JSON.parse(result)).toEqual([{
        id: "m1",
        threadId: "t1",
        from: "Alice <alice@x.com>",
        to: "",
        cc: "",
        subject: "Plans",
        date: "",
        snippet: "See you Friday",
        labels: ["INBOX", "UNREAD", "EA/Triaged"]
      }])

      const searchRequest = seen.find((each) => each.path === "/gmail/messages")

      expect(searchRequest?.query.get("q")).toBe("in:inbox")
      expect(searchRequest?.query.get("maxResults")).toBe("5")
    }))

  it.live("mail_get and mail_thread decode message bodies, resolve label names, and list attachments", () =>
    Effect.gen(function*() {
      const encodedBody = Buffer.from("Hello world", "utf8").toString("base64url")

      const labelList = [
        { id: "INBOX", name: "INBOX" },
        { id: "Label_7", name: "EA/Stet" }
      ]

      const message = {
        id: "m1",
        threadId: "t1",
        labelIds: ["INBOX", "Label_7"],
        payload: {
          partId: "",
          mimeType: "multipart/mixed",
          headers: [{ name: "Subject", value: "Report" }],
          parts: [
            { partId: "0", mimeType: "text/plain", body: { data: encodedBody } },
            {
              partId: "1",
              mimeType: "text/plain",
              filename: "notes.txt",
              body: { size: 4, data: Buffer.from("note", "utf8").toString("base64url") }
            }
          ]
        }
      }

      const got = yield* withEnv(
        ({ path }) =>
          path === "/gmail/labels"
            ? { status: 200, body: { labels: labelList } }
            : { status: 200, body: message },
        Tools.get({ id: "m1" })
      )

      expect(JSON.parse(got.result)).toMatchObject({
        id: "m1",
        labels: ["INBOX", "EA/Stet"],
        body: "Hello world",
        attachments: [{ id: "1", filename: "notes.txt", mimeType: "text/plain", size: 4, inline: false }]
      })

      const thread = yield* withEnv(
        ({ path }) =>
          path === "/gmail/labels"
            ? { status: 200, body: { labels: labelList } }
            : { status: 200, body: { id: "t1", messages: [message] } },
        Tools.thread({ id: "t1" })
      )

      expect(JSON.parse(thread.result)).toHaveLength(1)
      expect(JSON.parse(thread.result)[0].body).toBe("Hello world")
      expect(JSON.parse(thread.result)[0].labels).toEqual(["INBOX", "EA/Stet"])
    }))

  it.live("mail_attachment extracts text and resolves relative out paths against cwd", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const cwd = Paths.Directory.make(yield* fs.makeTempDirectoryScoped())
      const raw = new Uint8Array([0x41, 0x42, 0x43])

      const answer: Answer = () => ({
        status: 200,
        body: {
          id: "m1",
          threadId: "t1",
          payload: {
            partId: "",
            mimeType: "multipart/mixed",
            parts: [{
              partId: "1",
              mimeType: "text/plain",
              filename: "a.txt",
              body: { size: 3, data: Buffer.from(raw).toString("base64url") }
            }]
          }
        }
      })

      const extracted = yield* withEnv(answer, Tools.attachment(cwd, { id: "m1", part: "1" }))
      const extractedBody = JSON.parse(extracted.result)

      expect(extractedBody).toEqual({
        id: "1",
        filename: "a.txt",
        mimeType: "text/plain",
        size: 3,
        inline: false,
        text: "ABC"
      })
      expect(extractedBody.path).toBeUndefined()

      const saved = yield* withEnv(answer, Tools.attachment(cwd, { id: "m1", part: "1", out: "saved.txt" }))
      const expectedPath = path.join(cwd, "saved.txt")

      expect(JSON.parse(saved.result)).toMatchObject({ id: "1", path: expectedPath })
      expect(Uint8Array.from(yield* fs.readFile(expectedPath))).toEqual(raw)

      const missing = yield* withEnv(answer, Effect.flip(Tools.attachment(cwd, { id: "m1", part: "9" })))

      expect(missing.result._tag).toBe("AttachmentNotFound")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)))

  it.live("mail_send and mail_reply send RFC 2822 messages through Gmail", () =>
    Effect.gen(function*() {
      const sent = yield* withEnv(
        () => ({ status: 200, body: { id: "m-sent", threadId: "t-sent" } }),
        Tools.send({
          to: ["alice@x.com"],
          cc: ["bob@x.com"],
          bcc: ["carol@x.com"],
          subject: "Hello",
          body: "Hi there"
        })
      )

      expect(JSON.parse(sent.result)).toEqual({ action: "sent", id: "m-sent", threadId: "t-sent" })

      const raw = Buffer.from(JSON.parse(sent.seen[0]?.body ?? "").raw, "base64url").toString("utf8")

      expect(raw).toContain("To: alice@x.com")
      expect(raw).toContain("Cc: bob@x.com")
      expect(raw).toContain("Bcc: carol@x.com")
      expect(raw).toContain("Subject: Hello")

      const replied = yield* withEnv(
        ({ path }) =>
          path === "/gmail/messages/m1"
            ? {
              status: 200,
              body: {
                id: "m1",
                threadId: "t1",
                payload: {
                  headers: [
                    { name: "From", value: "Alice <alice@x.com>" },
                    { name: "Subject", value: "Question" },
                    { name: "Message-ID", value: "<orig@x.com>" }
                  ]
                }
              }
            }
            : { status: 200, body: { id: "m2", threadId: "t1" } },
        Tools.reply({ id: "m1", body: "Answer" })
      )

      expect(JSON.parse(replied.result)).toEqual({ action: "sent", id: "m2", threadId: "t1" })

      const replyBody = JSON.parse(replied.seen[1]?.body ?? "")

      expect(replyBody.threadId).toBe("t1")
      expect(Buffer.from(replyBody.raw, "base64url").toString("utf8")).toContain("In-Reply-To: <orig@x.com>")
    }))

  it.live("mail_labels and mail_label resolve names case-insensitively and let add win over remove", () =>
    Effect.gen(function*() {
      const labelList = [
        { id: "Label_1", name: "Work" },
        { id: "INBOX", name: "INBOX" },
        { id: "UNREAD", name: "UNREAD" }
      ]

      const listed = yield* withEnv(() => ({ status: 200, body: { labels: labelList } }), Tools.labels())

      expect(JSON.parse(listed.result)).toEqual(labelList)

      const answer: Answer = ({ path }) =>
        path === "/gmail/labels"
          ? { status: 200, body: { labels: labelList } }
          : { status: 200, body: { id: "m1", threadId: "t1", labelIds: ["Label_1", "INBOX"] } }

      const updated = yield* withEnv(
        answer,
        Tools.label({ id: "m1", add: ["work", "INBOX"], remove: ["inbox", "UNREAD"] })
      )

      expect(JSON.parse(updated.result)).toEqual({ id: "m1", labels: ["Work", "INBOX"] })
      expect(JSON.parse(updated.seen[1]?.body ?? "")).toEqual({
        addLabelIds: ["Label_1", "INBOX"],
        removeLabelIds: ["UNREAD"]
      })

      const unknown = yield* withEnv(answer, Effect.flip(Tools.label({ id: "m1", add: ["Nonexistent"] })))

      expect(unknown.result._tag).toBe("MailRefused")
    }))

  it.live("rejects invalid parameters with MailRefused without calling Google", () =>
    Effect.gen(function*() {
      const failures = yield* withEnv(
        () => ({ status: 500, body: {} }),
        Effect.forEach([
          Tools.search({ query: "" }),
          Tools.search({ query: "in:inbox", max: 0 }),
          Tools.search({ query: "in:inbox", max: 501 }),
          Tools.get({ id: "" }),
          Tools.thread({ id: "" }),
          Tools.send({ to: [], subject: "Hi", body: "Text" }),
          Tools.send({ to: ["   "], subject: "Hi", body: "Text" }),
          Tools.send({ to: ["a@x.com"], cc: [""], subject: "Hi", body: "Text" }),
          Tools.send({ to: ["a@x.com"], bcc: ["  "], subject: "Hi", body: "Text" }),
          Tools.send({ to: ["a@x.com"], body: "Text" }),
          Tools.reply({ id: "", body: "Hi" }),
          Tools.reply({ id: "m1", body: "Hi", to: [" "] }),
          Tools.reply({ id: "m1", body: "Hi", cc: [""] }),
          Tools.reply({ id: "m1", body: "Hi", bcc: ["   "] }),
          Tools.label({ id: "m1", add: [""] })
        ], (effect) => Effect.flip(effect))
      )

      expect(failures.result.every(Predicate.isTagged("MailRefused"))).toBe(true)
      expect(failures.seen).toEqual([])
    }))
})
