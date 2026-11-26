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

describe("Inbound.decide", () => {
  it("answers a text from someone on the allowlist, in their own thread", () => {
    const decision = Inbound.decide(newMessage, message(), allow)

    expect(decision).toEqual(
      Inbound.Decision.cases.Answer.make({
        chat: Wire.ChatGuid.make("iMessage;-;+15551234567"),
        thread: Thread.nameOf("+15551234567"),
        sender: Config.Handle.make("+15551234567"),
        text: Thread.Text.make("hello")
      })
    )
  })

  it("matches an email sender whatever its case", () => {
    expect(tagOf(Inbound.decide(newMessage, message({ handle: { address: "Me@Example.com" } }), allow))).toBe("answer")
  })

  it.each([
    ["an event that isn't a new message", Wire.EventType.make("updated-message"), message(), "notNew"],
    ["eld's own sends", newMessage, message({ isFromMe: true }), "fromEld"],
    ["reactions", newMessage, message({ associatedMessageType: "love" }), "reaction"],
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
})
