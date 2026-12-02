import { describe, expect, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { Time } from "eld"
import * as Mail from "../src/Mail.ts"
import * as Wire from "../src/Wire.ts"

const encoded = (text: string) => Wire.Encoded.make(Buffer.from(text, "utf8").toString("base64url"))

const message = (payload: Wire.Part): Wire.Message => ({
  id: Wire.MessageId.make("m1"),
  threadId: Wire.ThreadId.make("t1"),
  payload
})

const headers = (pairs: Record<string, string>) =>
  Object.entries(pairs).map(([name, value]) => ({
    name: Wire.Header.fields.name.make(name),
    value: Wire.Header.fields.value.make(value)
  }))

describe("Mail.body", () => {
  it("prefers the plain-text part, wherever it sits", () => {
    const body = Mail.body(message({
      mimeType: Wire.MimeType.make("multipart/alternative"),
      parts: [
        { mimeType: Wire.MimeType.make("text/html"), body: { data: encoded("<p>html</p>") } },
        { mimeType: Wire.MimeType.make("text/plain"), body: { data: encoded("plain words") } }
      ]
    }))

    expect(body).toBe("plain words")
  })

  it("falls back to the HTML part's text, without tags, scripts or styles", () => {
    const body = Mail.body(message({
      mimeType: Wire.MimeType.make("text/html"),
      body: { data: encoded("<style>p{}</style><p>Hi &amp; bye</p><script>x()</script>") }
    }))

    expect(body).toBe("Hi & bye")
  })

  it("skips attachments", () => {
    const body = Mail.body(message({
      parts: [{
        mimeType: Wire.MimeType.make("text/plain"),
        filename: Wire.Filename.make("notes.txt"),
        body: { data: encoded("attached") }
      }]
    }))

    expect(body).toBe("")
  })
})

describe("Mail.summary", () => {
  it("reads the headers it shows, whatever their case", () => {
    const summary = Mail.summary(message({ headers: headers({ from: "A <a@x.com>", SUBJECT: "Hello" }) }))

    expect(summary.from).toBe("A <a@x.com>")
    expect(summary.subject).toBe("Hello")
    expect(summary.to).toBe("")
  })
})

describe("Mail.compose", () => {
  it("writes a UTF-8 plain-text message with its threading headers", () => {
    const raw = Buffer.from(
      Mail.compose({
        to: [Mail.address("a@x.com"), Mail.address("b@x.com")],
        cc: [],
        bcc: [Mail.address("c@x.com")],
        subject: Mail.subject("Café"),
        body: Mail.Body.make("Hi — there"),
        inReplyTo: Mail.MessageIdHeader.make("<1@x.com>"),
        references: Mail.ReferencesHeader.make("<0@x.com> <1@x.com>")
      }),
      "base64url"
    ).toString("utf8")

    const [head = "", body = ""] = raw.split("\r\n\r\n")

    expect(head).toContain("To: a@x.com, b@x.com")
    expect(head).toContain("Bcc: c@x.com")
    expect(head).not.toContain("Cc:")
    expect(head).toContain(`Subject: =?UTF-8?B?${Buffer.from("Café").toString("base64")}?=`)
    expect(head).toContain("In-Reply-To: <1@x.com>")
    expect(Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8")).toBe("Hi — there")
  })

  it("keeps a reply's subject when it already starts with Re:", () => {
    expect(Mail.replySubject("RE: plans")).toBe("RE: plans")
    expect(Mail.replySubject("plans")).toBe("Re: plans")
  })
})

describe("Mail.added", () => {
  it("keeps each message added to the label once", () => {
    const inbox = Wire.LabelId.make("INBOX")

    const added = (id: string, labels: ReadonlyArray<string>) => ({
      message: {
        id: Wire.MessageId.make(id),
        threadId: Wire.ThreadId.make("t"),
        labelIds: labels.map((label) => Wire.LabelId.make(label))
      }
    })

    const found = Mail.added(
      [{ messagesAdded: [added("a", ["INBOX"]), added("b", ["SENT"])] }, { messagesAdded: [added("a", ["INBOX"])] }],
      inbox
    )

    expect(found.map((each) => each.id)).toEqual(["a"])
  })
})

const labelId = (value: string) => Wire.LabelId.make(value)

const ms = (value: number) => Time.EpochMillis.make(value)

describe("Mail.labelChanges", () => {
  it("deduplicates both lists and lets add win over remove", () => {
    const result = Mail.labelChanges([labelId("A"), labelId("B"), labelId("A")], [
      labelId("B"),
      labelId("C"),
      labelId("C")
    ])

    expect(result).toEqual({ add: [labelId("A"), labelId("B")], remove: [labelId("C")] })
  })

  it("keeps disjoint lists intact", () => {
    const result = Mail.labelChanges([labelId("A")], [labelId("B")])

    expect(result).toEqual({ add: [labelId("A")], remove: [labelId("B")] })
  })
})

describe("Mail.receivedAt", () => {
  const decode = Schema.decodeUnknownSync(Wire.Message)

  it("parses Gmail's internalDate into epoch millis", () => {
    const found = Mail.receivedAt(decode({ id: "m1", threadId: "t1", internalDate: "1735689600123" }))

    expect(found).toEqual(Option.some(Time.EpochMillis.make(1_735_689_600_123)))
  })

  it("returns none when internalDate is absent or overflows safe integers", () => {
    expect(Mail.receivedAt(decode({ id: "m1", threadId: "t1" }))).toEqual(Option.none())
    expect(Mail.receivedAt(decode({ id: "m1", threadId: "t1", internalDate: "99999999999999999999999" }))).toEqual(
      Option.none()
    )
  })
})

describe("Mail.clampedAt", () => {
  it("keeps received when it is at or before now, clamps future times to now, and falls back to now", () => {
    expect(Mail.clampedAt(Option.some(ms(900)), ms(1000))).toBe(900)
    expect(Mail.clampedAt(Option.some(ms(1500)), ms(1000))).toBe(1000)
    expect(Mail.clampedAt(Option.none(), ms(1000))).toBe(1000)
  })
})
