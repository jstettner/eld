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
        said: Inbound.Said.cases.Text.make({ text: Thread.Text.make("hello") })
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
    ["messages without text", newMessage, message({ text: "  " }), "noText"],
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
      Option.some(Inbound.Said.cases.Reply.make({ text: Thread.Text.make("hello"), to: Wire.MessageGuid.make("m0") }))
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

const reply = Inbound.Said.cases.Reply.make({ text: Thread.Text.make("yes"), to: Wire.MessageGuid.make("m0") })

describe("Inbound.text", () => {
  it("passes a plain text through", () => {
    const said = Inbound.Said.cases.Text.make({ text: Thread.Text.make("hello") })

    expect(Inbound.text(said, Option.none())).toBe("hello")
  })

  it("starts a reply with the text it answers, saying the agent sent it", () => {
    expect(Inbound.text(reply, Option.some(found()))).toBe("[Replying to your message “lunch at noon?”]\n\nyes")
  })

  it("says when the text a reply answers is the person's own", () => {
    expect(Inbound.text(reply, Option.some(found({ isFromMe: false })))).toContain("their message “lunch at noon?”")
  })

  it("still answers a reply whose text couldn't be found", () => {
    expect(Inbound.text(reply, Option.none())).toBe("[Replying to an earlier message]\n\nyes")
  })

  it("quotes only the start of a long text", () => {
    const long = `${"the brief ".repeat(100)}the end`
    const said = Inbound.text(reply, Option.some(found({ text: long })))

    expect(said).toContain("the brief the brief")
    expect(said).not.toContain("the end")
    expect(said.length).toBeLessThan(long.length)
  })

  it("says what a tapback reacted to", () => {
    const said = Inbound.Said.cases.Reaction.make({ reaction: "love", to: Wire.MessageGuid.make("m0") })

    expect(Inbound.text(said, Option.some(found()))).toBe("[They loved your message “lunch at noon?”]")
  })
})
