import { describe, expect, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { Thread } from "eld"
import * as Config from "../src/Config.ts"
import * as Inbound from "../src/Inbound.ts"
import * as Wire from "../src/Wire.ts"

const allow = [Config.Handle.make("+15551234567"), Config.Handle.make("me@example.com")]

const decodeMessage = Schema.decodeUnknownSync(Wire.Message)

const message = (overrides: Partial<typeof Wire.Message.Encoded> = {}) =>
  Option.some(
    decodeMessage({
      guid: "m1",
      text: "hello",
      isFromMe: false,
      handle: { address: "+15551234567" },
      chats: [{ guid: "iMessage;-;+15551234567" }],
      ...overrides
    })
  )

const decodeAttachment = Schema.decodeUnknownSync(Wire.Attachment)

const photo = (overrides: Partial<typeof Wire.Attachment.Encoded> = {}) =>
  decodeAttachment({
    guid: "at_0_photo",
    mimeType: "image/jpeg",
    transferName: "IMG_0001.JPG",
    totalBytes: 1024,
    ...overrides
  })

const newMessage = Wire.EventType.make("new-message")

const tagOf = (decision: Inbound.Decision): string =>
  Inbound.Decision.match(decision, { Ignore: ({ why }) => why, Answer: () => "answer" })

const saidOf = (decision: Inbound.Decision): Option.Option<Inbound.Said> =>
  Inbound.Decision.match(decision, { Ignore: () => Option.none(), Answer: ({ said }) => Option.some(said) })

describe("Inbound.decide", () => {
  it("answers a text from someone on the allowlist, in their own thread", () => {
    const decision = Inbound.decide(newMessage, message(), allow)

    expect(decision).toEqual(
      Inbound.Decision.cases.Answer.make({
        chat: Wire.ChatGuid.make("iMessage;-;+15551234567"),
        thread: Thread.nameOf("+15551234567"),
        sender: Config.Handle.make("+15551234567"),
        said: Inbound.Said.cases.Text.make({ text: Thread.Text.make("hello"), images: [] })
      })
    )
  })

  it("matches an email sender whatever its case", () => {
    expect(tagOf(Inbound.decide(newMessage, message({ handle: { address: "Me@Example.com" } }), allow))).toBe("answer")
  })

  it.each([
    ["an event that isn't a new message", Wire.EventType.make("updated-message"), message(), "notNew"],
    ["eld's own sends", newMessage, message({ isFromMe: true }), "fromEld"],
    [
      "removed reactions",
      newMessage,
      message({ associatedMessageType: "-love", associatedMessageGuid: "p:0/m0" }),
      "reaction"
    ],
    [
      "stickers",
      newMessage,
      message({ associatedMessageType: "sticker", associatedMessageGuid: "p:0/m0" }),
      "reaction"
    ],
    ["reactions to no message", newMessage, message({ associatedMessageType: "love" }), "reaction"],
    [
      "reactions from someone not on the allowlist",
      newMessage,
      message({
        associatedMessageType: "love",
        associatedMessageGuid: "p:0/m0",
        handle: { address: "+15559999999" }
      }),
      "notAllowed"
    ],
    ["messages without text or images", newMessage, message({ text: "  " }), "noText"],
    [
      "messages with only non-image, hidden or sticker attachments",
      newMessage,
      message({
        text: "\ufffc",
        attachments: [
          { guid: "a1", mimeType: "application/pdf", transferName: "doc.pdf" },
          { guid: "a2", mimeType: "image/png", hideAttachment: true },
          { guid: "a3", mimeType: "image/png", isSticker: true }
        ]
      }),
      "noText"
    ],
    ["messages with no chat", newMessage, message({ chats: [] }), "noChat"],
    ["group chats", newMessage, message({ chats: [{ guid: "iMessage;+;chat1234" }] }), "group"],
    ["senders not on the allowlist", newMessage, message({ handle: { address: "+15559999999" } }), "notAllowed"],
    ["messages with no sender", newMessage, message({ handle: null }), "notAllowed"]
  ])("ignores %s", (_, type, input, why) => {
    expect(tagOf(Inbound.decide(type, input, allow))).toBe(why)
  })

  it("ignores a body that isn't a message", () => {
    expect(tagOf(Inbound.decide(newMessage, Option.none(), allow))).toBe("notNew")
  })

  it("answers a reply to a particular text, pointing at that text", () => {
    expect(saidOf(Inbound.decide(newMessage, message({ threadOriginatorGuid: "m0" }), allow))).toEqual(
      Option.some(
        Inbound.Said.cases.Reply.make({
          text: Thread.Text.make("hello"),
          images: [],
          to: Wire.MessageGuid.make("m0")
        })
      )
    )
  })

  it("answers an image-only message, stripping iMessage placeholder characters", () => {
    const att = photo({ guid: "at_heic", mimeType: null, uti: "public.heic", transferName: "IMG_1.HEIC" })
    const incoming = message({ text: "\ufffc", attachments: [att] })

    expect(saidOf(Inbound.decide(newMessage, incoming, allow))).toEqual(
      Option.some(Inbound.Said.cases.Text.make({ text: undefined, images: [att] }))
    )
  })

  it("answers an image with a caption and drops non-image or hidden attachments", () => {
    const keep = photo({ guid: "at_ext", mimeType: null, uti: null, transferName: "shot.webp" })

    const incoming = message({
      text: "\ufffc what plant is this?",
      attachments: [
        keep,
        photo({ guid: "at_hidden", hideAttachment: true }),
        photo({ guid: "at_pdf", mimeType: "application/pdf", transferName: "note.pdf" })
      ]
    })

    expect(saidOf(Inbound.decide(newMessage, incoming, allow))).toEqual(
      Option.some(Inbound.Said.cases.Text.make({ text: Thread.Text.make("what plant is this?"), images: [keep] }))
    )
  })

  it.each(["p:0/m0", "p:2/m0", "bp:m0"])("answers a tapback, pointing at the text it's on (%s)", (associated) => {
    const tapback = message({ associatedMessageType: "love", associatedMessageGuid: associated, text: "Loved “hi”" })

    expect(saidOf(Inbound.decide(newMessage, tapback, allow))).toEqual(
      Option.some(Inbound.Said.cases.Reaction.make({ reaction: "love", to: Wire.MessageGuid.make("m0") }))
    )
  })
})

const found = (overrides: Partial<typeof Wire.Message.Encoded> = {}) =>
  Option.getOrThrow(message({ guid: "m0", text: "lunch at noon?", isFromMe: true, ...overrides }))

const reply = Inbound.Said.cases.Reply.make({
  text: Thread.Text.make("yes"),
  images: [],
  to: Wire.MessageGuid.make("m0")
})

const downloaded = (data: string) => ({
  data: Thread.ImageData.make(data),
  mimeType: Thread.MimeType.make("image/jpeg")
})

describe("Inbound.decodeImage", () => {
  it("uses the server's converted content type over the original attachment metadata", () => {
    const heic = photo({ mimeType: "image/heic", uti: "public.heic", transferName: "IMG.HEIC" })
    const bytes = new Uint8Array([0xff, 0xd8, 0xff])

    expect(Inbound.decodeImage(bytes, Option.some(Wire.MimeType.make("image/jpeg; charset=binary")), heic)).toEqual(
      Option.some({
        data: Thread.ImageData.make(Buffer.from(bytes).toString("base64")),
        mimeType: Thread.MimeType.make("image/jpeg")
      })
    )
  })

  it("falls back to the attachment metadata when the download header isn't an image type", () => {
    const png = photo({ mimeType: null, uti: "public.png" })
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47])

    expect(Inbound.decodeImage(bytes, Option.some(Wire.MimeType.make("application/octet-stream")), png)).toEqual(
      Option.some({
        data: Thread.ImageData.make(Buffer.from(bytes).toString("base64")),
        mimeType: Thread.MimeType.make("image/png")
      })
    )
  })

  it("rejects empty downloads", () => {
    expect(Inbound.decodeImage(new Uint8Array([]), Option.some(Wire.MimeType.make("image/jpeg")), photo())).toEqual(
      Option.none()
    )
  })
})

describe("Inbound.withinLimit", () => {
  it("allows normal or unknown sizes and rejects huge attachments", () => {
    expect(Inbound.withinLimit(photo({ totalBytes: 5_000_000 }))).toBe(true)
    expect(Inbound.withinLimit(photo({ totalBytes: null }))).toBe(true)
    expect(Inbound.withinLimit(photo({ totalBytes: 30 * 1024 * 1024 }))).toBe(false)
  })
})

describe("Inbound.message", () => {
  it("passes a plain text through", () => {
    const said = Inbound.Said.cases.Text.make({ text: Thread.Text.make("hello"), images: [] })

    expect(Inbound.message(said, Option.none(), [])).toEqual({ text: "hello", images: [] })
  })

  it("labels an image-only message and attaches the downloaded images", () => {
    const single = Inbound.Said.cases.Text.make({ text: undefined, images: [photo()] })

    const pair = Inbound.Said.cases.Text.make({
      text: undefined,
      images: [photo({ guid: "a1" }), photo({ guid: "a2" })]
    })

    expect(Inbound.message(single, Option.none(), [downloaded("MQ==")])).toEqual({
      text: "[Sent an image]",
      images: [downloaded("MQ==")]
    })
    expect(Inbound.message(pair, Option.none(), [downloaded("MQ=="), downloaded("Mg==")])).toEqual({
      text: "[Sent 2 images]",
      images: [downloaded("MQ=="), downloaded("Mg==")]
    })
  })

  it("keeps the caption when images download, and notes any image that couldn't be downloaded", () => {
    const withCaption = Inbound.Said.cases.Text.make({
      text: Thread.Text.make("look at this"),
      images: [photo()]
    })

    expect(Inbound.message(withCaption, Option.none(), [downloaded("MQ==")])).toEqual({
      text: "look at this",
      images: [downloaded("MQ==")]
    })
    expect(Inbound.message(withCaption, Option.none(), [])).toEqual({
      text: "look at this\n\n[An attached image couldn't be downloaded]",
      images: []
    })

    const noCaption = Inbound.Said.cases.Text.make({
      text: undefined,
      images: [photo({ guid: "a1" }), photo({ guid: "a2" })]
    })

    expect(Inbound.message(noCaption, Option.none(), [downloaded("MQ==")])).toEqual({
      text: "[Sent 1 image; 1 other image couldn't be downloaded]",
      images: [downloaded("MQ==")]
    })
    expect(Inbound.message(noCaption, Option.none(), [])).toEqual({
      text: "[They sent 2 images, but eld couldn't download them]",
      images: []
    })
  })

  it("starts a reply with the text it answers, saying the agent sent it", () => {
    expect(Inbound.message(reply, Option.some(found()), []).text).toBe(
      "[Replying to your message “lunch at noon?”]\n\nyes"
    )
  })

  it("says when the text a reply answers is the person's own", () => {
    expect(Inbound.message(reply, Option.some(found({ isFromMe: false })), []).text).toContain(
      "their message “lunch at noon?”"
    )
  })

  it("names an image-only message when someone replies to or taps back on it", () => {
    const original = found({ text: null, isFromMe: false, attachments: [photo()] })

    expect(Inbound.message(reply, Option.some(original), []).text).toBe("[Replying to their image]\n\nyes")

    const reaction = Inbound.Said.cases.Reaction.make({ reaction: "love", to: Wire.MessageGuid.make("m0") })

    expect(Inbound.message(reaction, Option.some(original), []).text).toBe("[They loved their image]")
  })

  it("still answers a reply whose text couldn't be found", () => {
    expect(Inbound.message(reply, Option.none(), []).text).toBe("[Replying to an earlier message]\n\nyes")
  })

  it("quotes only the start of a long text", () => {
    const long = `${"the brief ".repeat(100)}the end`
    const result = Inbound.message(reply, Option.some(found({ text: long })), []).text

    expect(result).toContain("the brief the brief")
    expect(result).not.toContain("the end")
    expect(result.length).toBeLessThan(long.length)
  })

  it("says what a tapback reacted to", () => {
    const said = Inbound.Said.cases.Reaction.make({ reaction: "love", to: Wire.MessageGuid.make("m0") })

    expect(Inbound.message(said, Option.some(found()), []).text).toBe("[They loved your message “lunch at noon?”]")
  })
})
