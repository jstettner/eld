import { describe, expect, it } from "@effect/vitest"
import { Thread } from "eld"

describe("Thread", () => {
  it("names a thread safely from any chat id", () => {
    expect(Thread.nameOf("+15551234567")).toBe("+15551234567")
    expect(Thread.nameOf("iMessage;+;chat 12/34")).toBe("iMessage_+_chat_12_34")
    expect(Thread.nameOf("")).toBe("_")
  })
})
