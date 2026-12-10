import { describe, expect, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import { Settings, Thread } from "eld"
import * as Config from "../src/Config.ts"
import * as Inbound from "../src/Inbound.ts"
import * as Wire from "../src/Wire.ts"

const decodeConfig = Schema.decodeUnknownSync(Config.Config)

const OWNER = "+15551234567"

const SAM = "+15557654321"

const MOM = "+15552222222"

const DAD = "+15553333333"

const STRANGER = "+15559999999"

const baseConfig = decodeConfig({
  session: "imessage",
  password: "s3cret",
  allow: [OWNER, "me@example.com"],
  owner: OWNER
})

const groupConfig = decodeConfig({
  session: "imessage",
  groupSession: "imessage-group",
  password: "s3cret",
  allow: [OWNER, "me@example.com"],
  owner: OWNER,
  trusted: [SAM, MOM, DAD, "sam@example.com"],
  people: {
    [OWNER]: "Alex",
    [SAM]: "Sam",
    [MOM]: "Mom",
    [DAD]: "Dad"
  }
})

const decodeMessage = Schema.decodeUnknownSync(Wire.Message)

const decodeChat = Schema.decodeUnknownSync(Wire.Chat)

const message = (overrides: Partial<typeof Wire.Message.Encoded> = {}) =>
  Option.some(
    decodeMessage({
      guid: "m1",
      text: "hello",
      isFromMe: false,
      handle: { address: OWNER },
      chats: [{ guid: `iMessage;-;${OWNER}` }],
      ...overrides
    })
  )

const groupMsg = (overrides: Partial<typeof Wire.Message.Encoded> = {}) =>
  message({
    handle: { address: SAM },
    chats: [{ guid: "iMessage;+;chat1234" }],
    ...overrides
  })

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
  Inbound.Decision.match(decision, {
    Ignore: ({ why }) => why,
    Direct: () => "direct",
    Group: () => "group"
  })

const saidOf = (decision: Inbound.Decision): Option.Option<Inbound.Said> =>
  Inbound.Decision.match(decision, {
    Ignore: () => Option.none(),
    Direct: ({ said }) => Option.some(said),
    Group: ({ said }) => Option.some(said)
  })

const candidate = (overrides: Partial<typeof Wire.Message.Encoded> = {}) => {
  const decided = Inbound.decide(newMessage, groupMsg(overrides), groupConfig)

  if (!Inbound.Decision.guards.Group(decided)) throw new Error(`expected Group, got ${decided._tag}`)

  return decided
}

describe("Inbound.decide", () => {
  it("answers a direct text from someone on the allowlist, in their own thread", () => {
    const decision = Inbound.decide(newMessage, message(), baseConfig)

    expect(decision).toEqual(
      Inbound.Decision.cases.Direct.make({
        chat: Wire.ChatGuid.make(`iMessage;-;${OWNER}`),
        thread: Thread.nameOf(OWNER),
        sender: Config.Handle.make(OWNER),
        said: Inbound.Said.cases.Text.make({ text: Thread.Text.make("hello"), images: [] })
      })
    )
  })

  it("matches an email sender whatever its case", () => {
    expect(tagOf(Inbound.decide(newMessage, message({ handle: { address: "Me@Example.com" } }), baseConfig))).toBe(
      "direct"
    )
  })

  it("identifies a group chat candidate from owner or trusted when trusted handles exist", () => {
    expect(tagOf(Inbound.decide(newMessage, groupMsg({ handle: { address: SAM } }), groupConfig))).toBe("group")
    expect(tagOf(Inbound.decide(newMessage, groupMsg({ handle: { address: OWNER } }), groupConfig))).toBe("group")
  })

  it("does not allow a trusted-only handle to DM eld directly", () => {
    expect(
      tagOf(
        Inbound.decide(
          newMessage,
          message({ handle: { address: SAM }, chats: [{ guid: `iMessage;-;${SAM}` }] }),
          groupConfig
        )
      )
    ).toBe("notAllowed")
  })

  it.each([
    ["an event that isn't a new message", Wire.EventType.make("updated-message"), message(), baseConfig, "notNew"],
    ["eld's own sends", newMessage, message({ isFromMe: true }), baseConfig, "fromEld"],
    [
      "removed reactions",
      newMessage,
      message({ associatedMessageType: "-love", associatedMessageGuid: "p:0/m0" }),
      baseConfig,
      "reaction"
    ],
    [
      "stickers",
      newMessage,
      message({ associatedMessageType: "sticker", associatedMessageGuid: "p:0/m0" }),
      baseConfig,
      "reaction"
    ],
    ["reactions to no message", newMessage, message({ associatedMessageType: "love" }), baseConfig, "reaction"],
    [
      "reactions from someone not on the allowlist",
      newMessage,
      message({
        associatedMessageType: "love",
        associatedMessageGuid: "p:0/m0",
        handle: { address: STRANGER }
      }),
      baseConfig,
      "notAllowed"
    ],
    ["messages without text or images", newMessage, message({ text: "  " }), baseConfig, "noText"],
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
      baseConfig,
      "noText"
    ],
    ["messages with no chat", newMessage, message({ chats: [] }), baseConfig, "noChat"],
    [
      "group chats when no trusted handles are configured",
      newMessage,
      groupMsg({ handle: { address: OWNER } }),
      baseConfig,
      "groupNotTrusted"
    ],
    [
      "group chats from an untrusted sender",
      newMessage,
      groupMsg({ handle: { address: STRANGER } }),
      groupConfig,
      "notAllowed"
    ],
    [
      "group tapbacks from trusted members",
      newMessage,
      groupMsg({ associatedMessageType: "love", associatedMessageGuid: "p:0/m0" }),
      groupConfig,
      "groupReaction"
    ],
    ["senders not on the allowlist", newMessage, message({ handle: { address: STRANGER } }), baseConfig, "notAllowed"],
    ["messages with no sender", newMessage, message({ handle: null }), baseConfig, "notAllowed"]
  ])("ignores %s", (_, type, input, config, why) => {
    expect(tagOf(Inbound.decide(type, input, config))).toBe(why)
  })

  it("ignores a body that isn't a message", () => {
    expect(tagOf(Inbound.decide(newMessage, Option.none(), baseConfig))).toBe("notNew")
  })

  it("answers a reply to a particular text, pointing at that text", () => {
    expect(saidOf(Inbound.decide(newMessage, message({ threadOriginatorGuid: "m0" }), baseConfig))).toEqual(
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

    expect(saidOf(Inbound.decide(newMessage, incoming, baseConfig))).toEqual(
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

    expect(saidOf(Inbound.decide(newMessage, incoming, baseConfig))).toEqual(
      Option.some(Inbound.Said.cases.Text.make({ text: Thread.Text.make("what plant is this?"), images: [keep] }))
    )
  })

  it.each(["p:0/m0", "p:2/m0", "bp:m0"])("answers a tapback, pointing at the text it's on (%s)", (associated) => {
    const tapback = message({ associatedMessageType: "love", associatedMessageGuid: associated, text: "Loved “hi”" })

    expect(saidOf(Inbound.decide(newMessage, tapback, baseConfig))).toEqual(
      Option.some(Inbound.Said.cases.Reaction.make({ reaction: "love", to: Wire.MessageGuid.make("m0") }))
    )
  })
})

describe("Inbound.trustedParticipants", () => {
  it("normalizes, deduplicates, and accepts a trusted group chat", () => {
    const chat = decodeChat({
      guid: "iMessage;+;chat1234",
      participants: [{ address: "Sam@Example.com" }, { address: OWNER }, { address: "sam@example.com" }]
    })

    expect(Inbound.trustedParticipants(chat, groupConfig)).toEqual(
      Option.some([Config.Handle.make("sam@example.com"), Config.Handle.make(OWNER)])
    )
  })

  it("returns none when participants are missing, invalid, missing owner, too few, or include an untrusted handle", () => {
    expect(Inbound.trustedParticipants(decodeChat({ guid: "iMessage;+;chat1234" }), groupConfig)).toEqual(
      Option.none()
    )
    expect(
      Inbound.trustedParticipants(
        decodeChat({
          guid: "iMessage;+;chat1234",
          participants: [{ address: OWNER }, { address: "not-a-valid-handle" }]
        }),
        groupConfig
      )
    ).toEqual(Option.none())
    expect(
      Inbound.trustedParticipants(
        decodeChat({ guid: "iMessage;+;chat1234", participants: [{ address: OWNER }] }),
        groupConfig
      )
    ).toEqual(Option.none())
    expect(
      Inbound.trustedParticipants(
        decodeChat({ guid: "iMessage;+;chat1234", participants: [{ address: SAM }, { address: MOM }] }),
        groupConfig
      )
    ).toEqual(Option.none())
    expect(
      Inbound.trustedParticipants(
        decodeChat({
          guid: "iMessage;+;chat1234",
          participants: [{ address: OWNER }, { address: SAM }, { address: STRANGER }]
        }),
        groupConfig
      )
    ).toEqual(Option.none())
  })
})

const handles = (...raw: ReadonlyArray<string>) => raw.map((each) => Config.Handle.make(each))

const found = (overrides: Partial<typeof Wire.Message.Encoded> = {}) =>
  Option.getOrThrow(message({ guid: "m0", text: "lunch at noon?", isFromMe: true, ...overrides }))

describe("Inbound.groupDecide", () => {
  it("ignores group chats that fail membership checks", () => {
    const msg = candidate({ text: "hey eld" })

    expect(Inbound.groupDecide(msg, handles(OWNER), Option.none(), groupConfig)).toEqual(
      Inbound.GroupDecision.cases.Ignore.make({ why: "groupNotTrusted" })
    )
    expect(Inbound.groupDecide(msg, handles(SAM, MOM), Option.none(), groupConfig)).toEqual(
      Inbound.GroupDecision.cases.Ignore.make({ why: "groupNotTrusted" })
    )
    expect(Inbound.groupDecide(msg, handles(OWNER, SAM, STRANGER), Option.none(), groupConfig)).toEqual(
      Inbound.GroupDecision.cases.Ignore.make({ why: "groupNotTrusted" })
    )

    const strangerCandidate = Inbound.Decision.cases.Group.make({
      chat: Wire.ChatGuid.make("iMessage;+;chat1234"),
      sender: Config.Handle.make(STRANGER),
      said: Inbound.Said.cases.Text.make({ text: Thread.Text.make("hey eld"), images: [] })
    })

    expect(Inbound.groupDecide(strangerCandidate, handles(OWNER, SAM), Option.none(), groupConfig)).toEqual(
      Inbound.GroupDecision.cases.Ignore.make({ why: "notAllowed" })
    )
  })

  it("ignores group tapbacks", () => {
    const reactionCandidate = Inbound.Decision.cases.Group.make({
      chat: Wire.ChatGuid.make("iMessage;+;chat1234"),
      sender: Config.Handle.make(SAM),
      said: Inbound.Said.cases.Reaction.make({ reaction: "love", to: Wire.MessageGuid.make("m0") })
    })

    expect(Inbound.groupDecide(reactionCandidate, handles(OWNER, SAM), Option.none(), groupConfig)).toEqual(
      Inbound.GroupDecision.cases.Ignore.make({ why: "groupReaction" })
    )
  })

  it.each(["eld", "Eld", "ELD", "hey eld, what's for dinner?", "@eld help", "eld's turn"])(
    "wakes on word-boundary mention (%s)",
    (text) => {
      const decision = Inbound.groupDecide(candidate({ text }), handles(OWNER, SAM), Option.none(), groupConfig)

      expect(Inbound.GroupDecision.guards.Answer(decision)).toBe(true)

      if (Inbound.GroupDecision.guards.Answer(decision)) {
        expect(decision.thread).toBe("sam")
        expect(decision.members).toEqual(["Alex", "Sam"])
        expect(decision.recipients).toEqual([OWNER, SAM])
        expect(decision.commands).toBe("denied")
        expect(decision.command).toBe(false)
      }
    }
  )

  it.each(["what about Thai food?", "I held the door", "playing on the field", "ask the elder", "yield sign"])(
    "passively hears messages that don't mention eld as a whole word (%s)",
    (text) => {
      const decision = Inbound.groupDecide(candidate({ text }), handles(OWNER, SAM), Option.none(), groupConfig)

      expect(decision).toEqual(
        Inbound.GroupDecision.cases.Hear.make({
          thread: Thread.Name.make("sam"),
          text: Thread.Text.make(`[Sam] ${text}`)
        })
      )
    }
  )

  it("wakes on a direct reply to eld's message without requiring a mention", () => {
    const decision = Inbound.groupDecide(
      candidate({ text: "yes please", threadOriginatorGuid: "m0" }),
      handles(OWNER, SAM),
      Option.some(found({ isFromMe: true, text: "Thai at 7?" })),
      groupConfig
    )

    expect(Inbound.GroupDecision.guards.Answer(decision)).toBe(true)
  })

  it("passively hears a reply to another person unless eld is mentioned", () => {
    const replyToAlex = Option.some(found({ isFromMe: false, handle: { address: OWNER }, text: "dinner?" }))

    expect(
      Inbound.groupDecide(
        candidate({ text: "what about Thai food?", threadOriginatorGuid: "m0" }),
        handles(OWNER, SAM),
        replyToAlex,
        groupConfig
      )
    ).toEqual(
      Inbound.GroupDecision.cases.Hear.make({
        thread: Thread.Name.make("sam"),
        text: Thread.Text.make("[Sam replying to Alex's message “dinner?”]\n\nwhat about Thai food?")
      })
    )

    const withMention = Inbound.groupDecide(
      candidate({ text: "eld what do you think?", threadOriginatorGuid: "m0" }),
      handles(OWNER, SAM),
      replyToAlex,
      groupConfig
    )

    expect(Inbound.GroupDecision.guards.Answer(withMention)).toBe(true)
  })

  it("wakes on owner slash commands with commands allowed, but denies non-owner commands", () => {
    for (const cmd of ["/new", "/compact", "/status", "/STATUS"]) {
      const ownerDecision = Inbound.groupDecide(
        candidate({ handle: { address: OWNER }, text: cmd }),
        handles(OWNER, SAM),
        Option.none(),
        groupConfig
      )

      expect(Inbound.GroupDecision.guards.Answer(ownerDecision)).toBe(true)

      if (Inbound.GroupDecision.guards.Answer(ownerDecision)) {
        expect(ownerDecision.commands).toBe("allowed")
        expect(ownerDecision.command).toBe(true)
      }

      const otherDecision = Inbound.groupDecide(
        candidate({ handle: { address: SAM }, text: cmd }),
        handles(OWNER, SAM),
        Option.none(),
        groupConfig
      )

      expect(Inbound.GroupDecision.guards.Hear(otherDecision)).toBe(true)
    }

    const replyCmd = Inbound.groupDecide(
      candidate({ handle: { address: SAM }, text: "/new", threadOriginatorGuid: "m0" }),
      handles(OWNER, SAM),
      Option.some(found({ isFromMe: true })),
      groupConfig
    )

    expect(Inbound.GroupDecision.guards.Answer(replyCmd)).toBe(true)

    if (Inbound.GroupDecision.guards.Answer(replyCmd)) {
      expect(replyCmd.commands).toBe("denied")
      expect(replyCmd.command).toBe(false)
    }
  })

  it("names group threads from sorted lowercased non-owner names and falls back to handles", () => {
    const multi = Inbound.groupDecide(
      candidate({ text: "eld hi" }),
      handles(OWNER, MOM, DAD),
      Option.none(),
      groupConfig
    )

    expect(Inbound.GroupDecision.guards.Answer(multi)).toBe(true)

    if (Inbound.GroupDecision.guards.Answer(multi)) {
      expect(multi.thread).toBe("dad-mom")
      expect(multi.members).toEqual([
        Settings.PersonName.make("Alex"),
        Settings.PersonName.make("Mom"),
        Settings.PersonName.make("Dad")
      ])
    }

    const reversed = Inbound.groupDecide(
      candidate({ text: "eld hi" }),
      handles(DAD, OWNER, MOM),
      Option.none(),
      groupConfig
    )

    if (Inbound.GroupDecision.guards.Answer(reversed)) {
      expect(reversed.thread).toBe("dad-mom")
    }

    const unnamedConfig = decodeConfig({
      session: "imessage",
      password: "s3cret",
      allow: [OWNER],
      owner: OWNER,
      trusted: [SAM]
    })

    const unnamed = Inbound.groupDecide(
      candidate({ text: "eld hi" }),
      handles(OWNER, SAM),
      Option.none(),
      unnamedConfig
    )

    if (Inbound.GroupDecision.guards.Answer(unnamed)) {
      expect(unnamed.thread).toBe(SAM)
      expect(unnamed.members).toEqual([OWNER, SAM])
    }
  })
})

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

describe("Inbound.groupMessage", () => {
  it("labels a group message with the speaker's name or handle", () => {
    const said = Inbound.Said.cases.Text.make({ text: Thread.Text.make("what about Thai food?"), images: [] })

    expect(
      Inbound.groupMessage(said, Config.Handle.make(SAM), Option.none(), [], groupConfig.people, "denied")
    ).toEqual({
      text: "[Sam] what about Thai food?",
      images: []
    })

    expect(Inbound.groupMessage(said, Config.Handle.make(SAM), Option.none(), [], {}, "denied")).toEqual({
      text: `[${SAM}] what about Thai food?`,
      images: []
    })
  })

  it("keeps an allowed slash command bare so eld's command parser recognizes it", () => {
    const cmd = Inbound.Said.cases.Text.make({ text: Thread.Text.make("/new"), images: [] })

    expect(
      Inbound.groupMessage(cmd, Config.Handle.make(OWNER), Option.none(), [], groupConfig.people, "allowed").text
    ).toBe("/new")
    expect(
      Inbound.groupMessage(cmd, Config.Handle.make(SAM), Option.none(), [], groupConfig.people, "denied").text
    ).toBe("[Sam] /new")
  })

  it("attributes both speaker and target on group replies", () => {
    expect(
      Inbound.groupMessage(
        reply,
        Config.Handle.make(SAM),
        Option.some(found({ isFromMe: true, text: "Thai at 7?" })),
        [],
        groupConfig.people,
        "denied"
      ).text
    ).toBe("[Sam replying to your message “Thai at 7?”]\n\nyes")

    expect(
      Inbound.groupMessage(
        reply,
        Config.Handle.make(SAM),
        Option.some(found({ isFromMe: false, handle: { address: OWNER }, text: "dinner?" })),
        [],
        groupConfig.people,
        "denied"
      ).text
    ).toBe("[Sam replying to Alex's message “dinner?”]\n\nyes")

    expect(
      Inbound.groupMessage(reply, Config.Handle.make(SAM), Option.none(), [], groupConfig.people, "denied").text
    ).toBe("[Sam replying to an earlier message]\n\nyes")
  })
})
