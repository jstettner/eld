import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Option, Path, Ref, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { Extension, Job, Settings, Thread } from "eld"
import { Home } from "eld/Home"
import * as Packages from "eld/Packages"
import { Directory, File } from "eld/Paths"
import { Pi } from "eld/Pi"
import * as Signal from "eld/Signal/Signal"
import * as Command from "eld/Thread/Command"
import * as ThreadFiles from "eld/Thread/ThreadFiles"
import { fileURLToPath } from "node:url"
import { replies } from "./fixtures/CommandExtension.ts"
import { outcomes as groupOutcomes, Step as GroupStep } from "./fixtures/GroupExtension.ts"
import { attempts, observed, seen } from "./fixtures/RecordingExtension.ts"
import { steered as steeredTexts } from "./fixtures/SteerExtension.ts"

const fixture = fileURLToPath(new URL("./fixtures/RecordingExtension.ts", import.meta.url))

const settingsWith = (config: { readonly failFirst: boolean; readonly threads: ReadonlyArray<string> }) => ({
  sessions: { imessage: { model: "openai-codex/gpt-6.2-astra" } },
  packages: {
    recording: { module: fixture, session: "imessage", config }
  }
})

const homeIn = Effect.fn(function*(settings: typeof Settings.Settings.Encoded) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* fs.makeTempDirectoryScoped()

  yield* fs.writeFileString(path.join(root, "eld.json"), JSON.stringify(settings))

  return Home.of({
    root: Directory.make(root),
    settings: File.make(path.join(root, "eld.json")),
    secrets: File.make(path.join(root, "secrets.json")),
    jobs: Directory.make(path.join(root, "jobs")),
    state: File.make(path.join(root, "state.json")),
    signals: Directory.make(path.join(root, "signals")),
    calibration: Directory.make(path.join(root, "calibration")),
    sessions: Directory.make(path.join(root, "sessions")),
    runs: Directory.make(path.join(root, "runs")),
    socket: File.make(path.join(root, "eld.sock")),
    cwd: Directory.make(root)
  })
})

const countingPi = Effect.gen(function*() {
  const running = yield* Ref.make(new Map<string, number>())
  const peaks = yield* Ref.make(new Map<string, number>())
  const sessions = yield* Ref.make<ReadonlyArray<string>>([])
  const chats = yield* Ref.make<ReadonlyArray<string>>([])
  const groups = yield* Ref.make<ReadonlyArray<string>>([])
  const turned = yield* Ref.make<ReadonlyArray<Thread.Message>>([])
  const fresh = yield* Ref.make<ReadonlyArray<string>>([])
  const compacted = yield* Ref.make<ReadonlyArray<string>>([])
  const steered = yield* Ref.make<ReadonlyArray<Thread.Message>>([])
  const steeredSessions = yield* Ref.make<ReadonlyArray<string>>([])

  const pi = Pi.of({
    steer: Effect.fn("Pi.steer")(function*(name, thread, message) {
      yield* Ref.update(steered, (all) => [...all, message])
      yield* Ref.update(steeredSessions, (all) => [...all, `${name}/${thread}`])

      return Thread.Steered.make(message.text.startsWith("also"))
    }),
    compact: Effect.fn("Pi.compact")(function*(name, _session, { thread, group }) {
      yield* Ref.update(compacted, (all) => [...all, thread])

      if (group !== undefined) {
        yield* Ref.update(groups, (all) => [...all, `compact:${name}:${group.workspace}`])
      }

      return Command.Compaction.cases.Compacted.make({
        before: Command.Tokens.make(54_000),
        after: Command.Tokens.make(8_000)
      })
    }),
    run: Effect.fn("Pi.run")(function*() {
      return yield* Effect.die("no jobs in these tests")
    }),
    fresh: Effect.fn("Pi.fresh")(function*(_name, thread) {
      yield* Ref.update(fresh, (all) => [...all, thread])
    }),
    status: Effect.fn("Pi.status")(() =>
      Effect.succeed({
        model: Settings.ModelName.make("ollama/inkling-2-mini"),
        thinking: "medium" as const,
        context: Command.Context.cases.Known.make({
          tokens: Command.Tokens.make(21_000),
          window: Command.Tokens.make(262_144)
        }),
        messages: Command.Messages.make(34)
      })
    ),
    turn: Effect.fn("Pi.turn")(function*(name, session, { listener, thread, channel, group }, _zone, message, onEvent) {
      yield* Ref.update(turned, (all) => [...all, message])
      yield* Ref.update(sessions, (all) => [...all, `${name}:${session.model}`])
      yield* Ref.update(chats, (all) => [...all, `${listener}|${thread}|${channel}`])

      if (group !== undefined) {
        yield* Ref.update(groups, (all) => [...all, `${name}|${group.members.join(",")}|${group.workspace}`])
      }

      const now = (yield* Ref.get(running)).get(thread) ?? 0

      yield* Ref.update(running, (map) => new Map(map).set(thread, now + 1))
      yield* Ref.update(peaks, (map) => new Map(map).set(thread, Math.max(map.get(thread) ?? 0, now + 1)))
      Option.map(onEvent, (notify) => {
        notify(Thread.TurnEvent.cases.ToolStarted.make({
          id: Thread.CallId.make("c1"),
          tool: Settings.ToolName.make("read"),
          input: Thread.ToolInput.make({ path: "notes.md" })
        }))
        notify(Thread.TurnEvent.cases.ToolEnded.make({
          id: Thread.CallId.make("c1"),
          tool: Settings.ToolName.make("read"),
          ok: Thread.ToolOk.make(true)
        }))
      })
      yield* Effect.sleep("30 millis")
      yield* Ref.update(running, (map) => new Map(map).set(thread, (map.get(thread) ?? 1) - 1))

      return Thread.Reply.make("ok")
    })
  })

  return { pi, peaks, sessions, chats, groups, turned, fresh, compacted, steered, steeredSessions }
})

const decodeSettings = Schema.decodeUnknownSync(Settings.Settings)

const services = Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer)

const waitFor = (done: () => boolean) =>
  Effect.promise(async () => {
    while (!done()) await new Promise((resolve) => setTimeout(resolve, 10))
  })

describe("Packages", () => {
  it.live("runs one turn at a time per thread, and different threads side by side", () =>
    Effect.gen(function*() {
      seen.length = 0
      observed.length = 0
      attempts.count = 0

      const settings = settingsWith({ failFirst: false, threads: ["a", "a", "b"] })
      const home = yield* homeIn(settings)
      const { pi, peaks, sessions, chats } = yield* countingPi

      yield* Packages.start(decodeSettings(settings)).pipe(
        Effect.provideService(Home, home),
        Effect.provideService(Pi, pi)
      )
      yield* waitFor(() => seen.includes("done"))

      const peak = yield* Ref.get(peaks)

      expect(peak.get("a")).toBe(1)
      expect(peak.get("b")).toBe(1)
      expect(yield* Ref.get(sessions)).toEqual(Array(3).fill("imessage:openai-codex/gpt-6.2-astra"))
      expect((yield* Ref.get(chats)).toSorted()).toEqual([
        "recording|a|Replies arrive as test messages.",
        "recording|a|Replies arrive as test messages.",
        "recording|b|Replies arrive as test messages."
      ])
      expect(observed.toSorted()).toEqual([
        "a:ToolEnded:read",
        "a:ToolEnded:read",
        "a:ToolStarted:read",
        "a:ToolStarted:read",
        "b:ToolEnded:read",
        "b:ToolStarted:read"
      ])
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("answers /new, /status and /compact itself, and sends everything else to the model", () =>
    Effect.gen(function*() {
      replies.length = 0

      const settings = {
        sessions: { imessage: {} },
        packages: {
          commands: {
            module: fileURLToPath(new URL("./fixtures/CommandExtension.ts", import.meta.url)),
            session: "imessage",
            config: { texts: ["/new", "  /STATUS ", "/compact", "/new please"] }
          }
        }
      }

      const home = yield* homeIn(settings)
      const { pi, turned, fresh, compacted } = yield* countingPi

      yield* Packages.start(decodeSettings(settings)).pipe(
        Effect.provideService(Home, home),
        Effect.provideService(Pi, pi)
      )
      yield* waitFor(() => replies.includes("done"))

      expect(yield* Ref.get(fresh)).toEqual(["a"])
      expect((yield* Ref.get(turned)).map((each) => each.text)).toEqual(["/new please"])
      expect(replies[0]).toBe("Started a new conversation.")
      expect(replies[1]).toContain("21,000 of 262,144 tokens (8%)")
      expect(replies[1]).toContain("34 messages")
      expect(replies[2]).toBe("Compacted the conversation: 54,000 tokens down to about 8,000.")
      expect(yield* Ref.get(compacted)).toEqual(["a"])
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("passes images through to the model and doesn't treat captioned images as commands", () =>
    Effect.gen(function*() {
      replies.length = 0

      const photo = { data: Thread.ImageData.make("AQID"), mimeType: Thread.MimeType.make("image/jpeg") }

      const settings = {
        sessions: { imessage: {} },
        packages: {
          commands: {
            module: fileURLToPath(new URL("./fixtures/CommandExtension.ts", import.meta.url)),
            session: "imessage",
            config: { texts: ["/new"], images: [photo] }
          }
        }
      }

      const home = yield* homeIn(settings)
      const { pi, turned, fresh } = yield* countingPi

      yield* Packages.start(decodeSettings(settings)).pipe(
        Effect.provideService(Home, home),
        Effect.provideService(Pi, pi)
      )
      yield* waitFor(() => replies.includes("done"))

      expect(yield* Ref.get(fresh)).toEqual([])
      expect(yield* Ref.get(turned)).toEqual([{ text: "/new", images: [photo] }])
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("steers a text into the running turn, but never a command", () =>
    Effect.gen(function*() {
      steeredTexts.length = 0

      const settings = {
        sessions: { imessage: {} },
        packages: {
          steering: {
            module: fileURLToPath(new URL("./fixtures/SteerExtension.ts", import.meta.url)),
            session: "imessage",
            config: { texts: ["also bring the charger", "/status", "never mind"] }
          }
        }
      }

      const home = yield* homeIn(settings)
      const { pi, steered } = yield* countingPi

      yield* Packages.start(decodeSettings(settings)).pipe(
        Effect.provideService(Home, home),
        Effect.provideService(Pi, pi)
      )
      yield* waitFor(() => steeredTexts.includes("done"))

      expect(steeredTexts).toEqual(["also bring the charger: true", "/status: false", "never mind: false", "done"])
      expect((yield* Ref.get(steered)).map((each) => each.text)).toEqual(["also bring the charger", "never mind"])
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("leaves a text for a turn of its own when another session texted them since the turn began", () =>
    Effect.gen(function*() {
      steeredTexts.length = 0

      const settings = {
        sessions: { imessage: {} },
        packages: {
          steering: {
            module: fileURLToPath(new URL("./fixtures/SteerExtension.ts", import.meta.url)),
            session: "imessage",
            config: { texts: ["also check the pr", "note:the gift card offer expires sunday", "also skip that one"] }
          }
        }
      }

      const home = yield* homeIn(settings)
      const { pi, steered } = yield* countingPi

      yield* Packages.start(decodeSettings(settings)).pipe(
        Effect.provideService(Home, home),
        Effect.provideService(Pi, pi)
      )
      yield* waitFor(() => steeredTexts.includes("done"))

      expect(steeredTexts).toEqual(["also check the pr: true", "also skip that one: false", "done"])
      expect((yield* Ref.get(steered)).map((each) => each.text)).toEqual(["also check the pr"])
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("compacts a conversation left idle, once, and leaves busy ones alone", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path

      const settings = {
        sessions: { imessage: { compactAfterIdle: 60 } },
        packages: {
          commands: {
            module: fileURLToPath(new URL("./fixtures/CommandExtension.ts", import.meta.url)),
            session: "imessage",
            config: { texts: [] }
          }
        }
      }

      const home = yield* homeIn(settings)

      const conversation = Effect.fn(function*(thread: string, hoursAgo: number) {
        const folder = path.join(home.sessions, "imessage", thread)
        const file = path.join(folder, "conversation.jsonl")
        const at = new Date(Date.now() - hoursAgo * 3_600_000)

        yield* fs.makeDirectory(folder, { recursive: true })
        yield* fs.writeFileString(file, "{}\n")
        yield* fs.utimes(file, at, at)
      })

      yield* conversation("quiet", 3)
      yield* conversation("chatting", 0)

      const once = Effect.gen(function*() {
        const { pi, compacted } = yield* countingPi

        yield* Effect.scoped(
          Packages.start(decodeSettings(settings)).pipe(
            Effect.provideService(Home, home),
            Effect.provideService(Pi, pi),
            Effect.andThen(Effect.sleep("300 millis"))
          )
        )

        return yield* Ref.get(compacted)
      })

      expect(yield* once).toEqual(["quiet"])
      expect(yield* once).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("starts a listener again after it fails", () =>
    Effect.gen(function*() {
      seen.length = 0
      attempts.count = 0

      const settings = settingsWith({ failFirst: true, threads: ["a"] })
      const home = yield* homeIn(settings)
      const { pi } = yield* countingPi

      yield* Packages.start(decodeSettings(settings)).pipe(
        Effect.provideService(Home, home),
        Effect.provideService(Pi, pi)
      )
      yield* waitFor(() => seen.includes("done"))

      expect(attempts.count).toBe(2)
    }).pipe(Effect.scoped, Effect.provide(services)), 10_000)

  it.live("sends through the listener and leaves a note for the chat's next turn", () =>
    Effect.gen(function*() {
      seen.length = 0

      const home = yield* homeIn(settingsWith({ failFirst: false, threads: [] }))
      const text = Thread.Text.make("Your 3pm moved to 4.")
      const subject = Signal.Subject.make("gcal:ev-1")

      yield* Packages.send(Option.some(Extension.Recipient.make("+15551234567")), text, [subject]).pipe(
        Effect.provideService(Home, home)
      )

      expect(seen).toEqual(["sent Your 3pm moved to 4. to +15551234567"])

      const notes = yield* ThreadFiles.take(Job.SessionName.make("imessage"), Thread.nameOf("+15551234567")).pipe(
        Effect.provideService(Home, home)
      )

      expect(notes.map((note) => note.text)).toEqual([text])
      expect(notes.flatMap((note) => Thread.Note.guards.Sent(note) ? [note.about] : [])).toEqual([[subject]])
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("refuses a package whose key doesn't match the exported extension name", () =>
    Effect.gen(function*() {
      const settings = {
        sessions: { imessage: {} },
        packages: {
          wrong: { module: fixture, session: "imessage", config: { failFirst: false, threads: [] } }
        }
      }

      const home = yield* homeIn(settings)

      const error = yield* Packages.send(Option.none(), Thread.Text.make("hi"), []).pipe(
        Effect.provideService(Home, home),
        Effect.flip
      )

      expect(error._tag).toBe("LoadError")
      expect(error.message).toContain("exports recording, not wrong")
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("refuses a module that isn't an eld extension", () =>
    Effect.gen(function*() {
      const settings = {
        sessions: { imessage: {} },
        packages: {
          broken: {
            module: fileURLToPath(new URL("./Listeners.test.ts", import.meta.url)),
            session: "imessage",
            config: {}
          }
        }
      }

      const home = yield* homeIn(settings)

      const error = yield* Packages.send(Option.none(), Thread.Text.make("hi"), []).pipe(
        Effect.provideService(Home, home),
        Effect.flip
      )

      expect(error.message).toContain("doesn't export an eld extension")
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("fails groupTurn with NoGroupSession and makes hear/groupSteer no-ops when groupSession is absent", () =>
    Effect.gen(function*() {
      groupOutcomes.length = 0

      const settings = {
        sessions: { imessage: {} },
        packages: {
          "group-test": {
            module: fileURLToPath(new URL("./fixtures/GroupExtension.ts", import.meta.url)),
            session: "imessage",
            config: {
              steps: [
                GroupStep.cases.Turn.make({
                  thread: Thread.Name.make("chat-1"),
                  members: [Settings.PersonName.make("Rosa"), Settings.PersonName.make("Ben")],
                  text: Thread.Text.make("hello"),
                  commands: "denied"
                }),
                GroupStep.cases.Steer.make({
                  thread: Thread.Name.make("chat-1"),
                  text: Thread.Text.make("also this")
                }),
                GroupStep.cases.Hear.make({
                  thread: Thread.Name.make("chat-1"),
                  text: Thread.Text.make("[Ben] hi")
                })
              ]
            }
          }
        }
      }

      const home = yield* homeIn(settings)
      const { pi, steered, turned } = yield* countingPi

      yield* Packages.start(decodeSettings(settings)).pipe(
        Effect.provideService(Home, home),
        Effect.provideService(Pi, pi)
      )
      yield* waitFor(() => groupOutcomes.includes("done"))

      expect(groupOutcomes[0]).toContain("error:NoGroupSession:")
      expect(groupOutcomes[0]).toContain("groupSession")
      expect(groupOutcomes[1]).toBe("steer:also this:false")
      expect(groupOutcomes[2]).toBe("hear:[Ben] hi")
      expect(yield* Ref.get(turned)).toEqual([])
      expect(yield* Ref.get(steered)).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("routes groupTurn, groupSteer and hear to groupSession and restricts slash commands by commands flag", () =>
    Effect.gen(function*() {
      groupOutcomes.length = 0

      const settings = {
        sessions: { imessage: {}, "imessage-group": { model: "openai/gpt-6" } },
        packages: {
          "group-test": {
            module: fileURLToPath(new URL("./fixtures/GroupExtension.ts", import.meta.url)),
            session: "imessage",
            groupSession: "imessage-group",
            config: {
              steps: [
                GroupStep.cases.Turn.make({
                  thread: Thread.Name.make("chat-1"),
                  members: [Settings.PersonName.make("Rosa"), Settings.PersonName.make("Ben")],
                  text: Thread.Text.make("/new"),
                  commands: "denied"
                }),
                GroupStep.cases.Turn.make({
                  thread: Thread.Name.make("chat-1"),
                  members: [Settings.PersonName.make("Rosa"), Settings.PersonName.make("Ben")],
                  text: Thread.Text.make("/new"),
                  commands: "allowed"
                }),
                GroupStep.cases.Turn.make({
                  thread: Thread.Name.make("chat-1"),
                  members: [Settings.PersonName.make("Rosa"), Settings.PersonName.make("Ben")],
                  text: Thread.Text.make("/status"),
                  commands: "allowed"
                }),
                GroupStep.cases.Steer.make({
                  thread: Thread.Name.make("chat-1"),
                  text: Thread.Text.make("also bring snacks")
                }),
                GroupStep.cases.Steer.make({
                  thread: Thread.Name.make("chat-1"),
                  text: Thread.Text.make("/compact")
                }),
                GroupStep.cases.Hear.make({
                  thread: Thread.Name.make("chat-1"),
                  text: Thread.Text.make("[Ben] sounds good")
                })
              ]
            }
          }
        }
      }

      const home = yield* homeIn(settings)
      const path = yield* Path.Path
      const { pi, groups, turned, fresh, steered, steeredSessions } = yield* countingPi

      yield* Packages.start(decodeSettings(settings)).pipe(
        Effect.provideService(Home, home),
        Effect.provideService(Pi, pi)
      )
      yield* waitFor(() => groupOutcomes.includes("done"))

      expect(groupOutcomes[0]).toBe("turn:ok")
      expect(groupOutcomes[1]).toBe("turn:Started a new conversation.")
      expect(groupOutcomes[2]).toContain("21,000 of 262,144 tokens")
      expect(groupOutcomes[3]).toBe("steer:also bring snacks:true")
      expect(groupOutcomes[4]).toBe("steer:/compact:false")
      expect(groupOutcomes[5]).toBe("hear:[Ben] sounds good")
      expect((yield* Ref.get(turned)).map((each) => each.text)).toEqual(["/new"])
      expect(yield* Ref.get(fresh)).toEqual(["chat-1"])
      expect(yield* Ref.get(groups)).toEqual([
        `imessage-group|Rosa,Ben|${path.join(home.root, "workspaces", "chat-1")}`
      ])
      expect((yield* Ref.get(steered)).map((each) => each.text)).toEqual(["also bring snacks"])
      expect(yield* Ref.get(steeredSessions)).toEqual(["imessage-group/chat-1"])

      const notes = yield* ThreadFiles.take(Job.SessionName.make("imessage-group"), Thread.Name.make("chat-1")).pipe(
        Effect.provideService(Home, home)
      )

      expect(notes.map((entry) => [entry._tag, entry.text])).toEqual([["Heard", "[Ben] sounds good"]])
    }).pipe(Effect.scoped, Effect.provide(services)))

  it.live("compacts idle groupSession conversations using their group workspace", () =>
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path

      const settings = {
        sessions: { imessage: {}, "imessage-group": { compactAfterIdle: 60 } },
        packages: {
          commands: {
            module: fileURLToPath(new URL("./fixtures/CommandExtension.ts", import.meta.url)),
            session: "imessage",
            groupSession: "imessage-group",
            config: { texts: [] }
          }
        }
      }

      const home = yield* homeIn(settings)
      const folder = path.join(home.sessions, "imessage-group", "chat-9")
      const file = path.join(folder, "conversation.jsonl")
      const at = new Date(Date.now() - 3 * 3_600_000)

      yield* fs.makeDirectory(folder, { recursive: true })
      yield* fs.writeFileString(file, "{}\n")
      yield* fs.utimes(file, at, at)

      const { pi, compacted, groups } = yield* countingPi

      yield* Effect.scoped(
        Packages.start(decodeSettings(settings)).pipe(
          Effect.provideService(Home, home),
          Effect.provideService(Pi, pi),
          Effect.andThen(Effect.sleep("300 millis"))
        )
      )

      expect(yield* Ref.get(compacted)).toEqual(["chat-9"])
      expect(yield* Ref.get(groups)).toEqual([
        `compact:imessage-group:${path.join(home.root, "workspaces", "chat-9")}`
      ])
    }).pipe(Effect.scoped, Effect.provide(services)))
})
