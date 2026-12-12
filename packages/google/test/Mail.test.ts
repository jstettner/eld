import { describe, expect, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { Time } from "eld"
import * as Mail from "../src/Mail/Mail.ts"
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
  it("reads the headers it shows, whatever their case, and maps label ids to names", () => {
    const decodeLabel = Schema.decodeUnknownSync(Wire.Label)

    const known = [
      decodeLabel({ id: "Label_2", name: "EA/Triaged" }),
      decodeLabel({ id: "INBOX", name: "INBOX" })
    ]

    const mail: Wire.Message = {
      ...message({ headers: headers({ from: "A <a@x.com>", SUBJECT: "Hello" }) }),
      labelIds: [Wire.LabelId.make("INBOX"), Wire.LabelId.make("Label_2"), Wire.LabelId.make("Label_99")]
    }

    const summary = Mail.summary(mail, known)

    expect(summary.from).toBe("A <a@x.com>")
    expect(summary.subject).toBe("Hello")
    expect(summary.to).toBe("")
    expect(summary.labels).toEqual(["INBOX", "EA/Triaged", "Label_99"])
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

describe("Mail.replyDraft", () => {
  it("threads Reply-To, Message-ID and References, and lets explicit recipients override", () => {
    const original = message({
      headers: headers({
        From: "Alice <alice@x.com>",
        "Reply-To": "reply@x.com",
        Subject: "Weekend",
        "Message-ID": "<msg-2@x.com>",
        References: "<msg-1@x.com>"
      })
    })

    const defaultReply = Mail.replyDraft(original, Mail.Body.make("Sounds good"), [], [], [])

    expect(defaultReply.to).toEqual(["reply@x.com"])
    expect(defaultReply.subject).toBe("Re: Weekend")
    expect(defaultReply.inReplyTo).toBe("<msg-2@x.com>")
    expect(defaultReply.references).toBe("<msg-1@x.com> <msg-2@x.com>")

    const override = Mail.replyDraft(
      original,
      Mail.Body.make("Adding Bob"),
      [Mail.address("bob@x.com")],
      [Mail.address("carol@x.com")],
      []
    )

    expect(override.to).toEqual(["bob@x.com"])
    expect(override.cc).toEqual(["carol@x.com"])
  })
})

describe("Mail.resolveLabel", () => {
  const decodeLabel = Schema.decodeUnknownSync(Wire.Label)

  const known = [
    decodeLabel({ id: "Label_1", name: "Work" }),
    decodeLabel({ id: "INBOX", name: "INBOX" })
  ]

  it("matches by exact id or case-insensitive name, and returns none when absent", () => {
    expect(Mail.resolveLabel(known, Mail.LabelQuery.make("Label_1"))).toEqual(Option.some("Label_1"))
    expect(Mail.resolveLabel(known, Mail.LabelQuery.make("work"))).toEqual(Option.some("Label_1"))
    expect(Mail.resolveLabel(known, Mail.LabelQuery.make("inbox"))).toEqual(Option.some("INBOX"))
    expect(Mail.resolveLabel(known, Mail.LabelQuery.make("Missing"))).toEqual(Option.none())
  })
})

const added = (id: string, labels: ReadonlyArray<string>) => ({
  message: {
    id: Wire.MessageId.make(id),
    threadId: Wire.ThreadId.make("t"),
    labelIds: labels.map((label) => Wire.LabelId.make(label))
  }
})

describe("Mail.added", () => {
  it("keeps each message added to the label once", () => {
    const inbox = Wire.LabelId.make("INBOX")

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

describe("Mail.attachments", () => {
  it("lists external and inline attachments from nested multiparts while skipping text bodies", () => {
    const mail = message({
      partId: Wire.PartId.make(""),
      mimeType: Wire.MimeType.make("multipart/mixed"),
      parts: [
        {
          partId: Wire.PartId.make("0"),
          mimeType: Wire.MimeType.make("multipart/related"),
          parts: [
            {
              partId: Wire.PartId.make("0.0"),
              mimeType: Wire.MimeType.make("text/plain"),
              headers: headers({ "Content-Disposition": "inline" }),
              body: { data: encoded("Hello") }
            },
            {
              partId: Wire.PartId.make("0.1"),
              mimeType: Wire.MimeType.make("image/png"),
              filename: Wire.Filename.make("logo.png"),
              headers: headers({ "Content-Disposition": "inline; filename=\"logo.png\"", "Content-ID": "<logo>" }),
              body: { attachmentId: Wire.AttachmentId.make("att-logo"), size: Wire.ByteSize.make(1200) }
            }
          ]
        },
        {
          partId: Wire.PartId.make("1"),
          mimeType: Wire.MimeType.make("application/pdf"),
          filename: Wire.Filename.make("invoice.pdf"),
          headers: headers({ "Content-Disposition": "attachment; filename=\"invoice.pdf\"" }),
          body: { attachmentId: Wire.AttachmentId.make("att-pdf"), size: Wire.ByteSize.make(42_000) }
        },
        {
          partId: Wire.PartId.make("2"),
          mimeType: Wire.MimeType.make("text/plain"),
          filename: Wire.Filename.make("notes.txt"),
          headers: headers({ "Content-Type": "text/plain; charset=\"iso-8859-1\"" }),
          body: { data: encoded("attached") }
        }
      ]
    })

    const full = Mail.full(mail, [])

    expect(full.body).toBe("Hello")
    expect(full.attachments).toEqual([
      { id: "0.1", filename: "logo.png", mimeType: "image/png", size: 1200, inline: true },
      { id: "1", filename: "invoice.pdf", mimeType: "application/pdf", size: 42_000, inline: false },
      { id: "2", filename: "notes.txt", mimeType: "text/plain", size: 8, inline: false }
    ])

    const inlinePart = Mail.attachmentPart(mail, Wire.PartId.make("2"))

    expect(Option.isSome(inlinePart)).toBe(true)

    if (Option.isSome(inlinePart)) {
      expect(inlinePart.value.charset).toBe("iso-8859-1")
      expect(Mail.AttachmentSource.guards.Inline(inlinePart.value.source)).toBe(true)
    }

    expect(Mail.attachmentPart(mail, Wire.PartId.make("99"))).toEqual(Option.none())
  })

  it("extracts RFC 5987 and header filenames, unnamed calendar invites, and attachment-disposition text", () => {
    const mail = message({
      mimeType: Wire.MimeType.make("multipart/mixed"),
      parts: [
        {
          mimeType: Wire.MimeType.make("text/plain"),
          headers: headers({ "Content-Disposition": "attachment; filename*=UTF-8''caf%C3%A9.txt" }),
          body: { data: encoded("menu") }
        },
        {
          mimeType: Wire.MimeType.make("text/calendar"),
          body: { data: encoded("BEGIN:VCALENDAR") }
        },
        {
          mimeType: Wire.MimeType.make("application/octet-stream"),
          headers: headers({ "Content-Type": "application/octet-stream; name=\"data.bin\"" }),
          body: { size: Wire.ByteSize.make(0) }
        }
      ]
    })

    expect(Mail.body(mail)).toBe("")
    expect(Mail.attachments(mail)).toEqual([
      { id: "0", filename: "café.txt", mimeType: "text/plain", size: 4, inline: false },
      { id: "1", filename: undefined, mimeType: "text/calendar", size: 15, inline: false },
      { id: "2", filename: "data.bin", mimeType: "application/octet-stream", size: 0, inline: false }
    ])

    const empty = Mail.attachmentPart(mail, Wire.PartId.make("2"))

    expect(Option.isSome(empty) && Mail.AttachmentSource.guards.Empty(empty.value.source)).toBe(true)
  })

  it("keeps expanded message/rfc822 text out of the outer body while surfacing its attachments", () => {
    const mail = message({
      mimeType: Wire.MimeType.make("multipart/mixed"),
      parts: [
        {
          partId: Wire.PartId.make("0"),
          mimeType: Wire.MimeType.make("text/html"),
          body: { data: encoded("<p>Outer body</p>") }
        },
        {
          partId: Wire.PartId.make("1"),
          mimeType: Wire.MimeType.make("message/rfc822"),
          filename: Wire.Filename.make("forwarded.eml"),
          parts: [
            {
              partId: Wire.PartId.make("1.0"),
              mimeType: Wire.MimeType.make("text/plain"),
              body: { data: encoded("Inner body") }
            },
            {
              partId: Wire.PartId.make("1.1"),
              mimeType: Wire.MimeType.make("application/pdf"),
              filename: Wire.Filename.make("inner.pdf"),
              body: { attachmentId: Wire.AttachmentId.make("att-inner"), size: Wire.ByteSize.make(500) }
            }
          ]
        }
      ]
    })

    expect(Mail.body(mail)).toBe("Outer body")
    expect(Mail.attachments(mail)).toEqual([
      { id: "1.1", filename: "inner.pdf", mimeType: "application/pdf", size: 500, inline: false }
    ])
  })

  it("decodes base64url payloads into plain byte arrays", () => {
    const bytes = Mail.decodeBytes(encoded("hello?"))

    expect(new TextDecoder().decode(bytes)).toBe("hello?")
  })
})
