import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Clock, DateTime, Effect } from "effect"
import { TestClock } from "effect/testing"
import { Extension, Thread, Time } from "eld"
import * as Decision from "eld/Decision/Decision"
import * as DecisionFiles from "eld/Decision/DecisionFiles"
import * as Tools from "eld/Decision/Tools"
import * as Environment from "eld/Environment/Environment"
import { Home } from "eld/Home"
import * as Kind from "eld/Signal/Kind"
import * as Signal from "eld/Signal/Signal"
import { account } from "../account.ts"

const chat = Environment.Run.cases.Chat.make({
  listener: Extension.Name.make("bluebubbles"),
  thread: Thread.Name.make("+15551234567")
})

const newYork = DateTime.zoneMakeNamedUnsafe("America/New_York")

const withEnv = <A, E>(
  effect: Effect.Effect<A, E, Home | DateTime.CurrentTimeZone | NodeServices.NodeServices>
) =>
  effect.pipe(
    Effect.provideServiceEffect(Home, account()),
    Effect.provide(DateTime.layerCurrentZone(newYork)),
    Effect.scoped,
    Effect.provide(NodeServices.layer)
  )

const decided = Effect.map(DecisionFiles.all(), (entries) => entries.filter(Decision.Entry.guards.Decided))

describe("Tools.decide", () => {
  it.effect("records each subject's decision, made in the run it was called from", () =>
    withEnv(Effect.gen(function*() {
      yield* Tools.decide(chat, { subjects: ["gmail:me@example.com/1", "vault:tasks/a.md"], decision: "silent" })

      const entries = yield* decided

      expect(entries.map((entry) => entry.subject)).toEqual(["gmail:me@example.com/1", "vault:tasks/a.md"])
      expect(entries.map((entry) => entry.disposition._tag)).toEqual(["Silent", "Silent"])
      expect(entries.map((entry) => entry.by)).toEqual([chat, chat])
    })))

  it.effect("holds a subject until a time given with its zone", () =>
    withEnv(Effect.gen(function*() {
      yield* Tools.decide(chat, {
        subjects: ["vault:tasks/a.md"],
        decision: "held",
        until: "2026-12-01T09:00:00-05:00"
      })

      expect((yield* decided).map((entry) => entry.disposition)).toEqual([
        Decision.Disposition.cases.Held.make({ until: Time.EpochMillis.make(Date.parse("2026-12-01T14:00:00Z")) })
      ])
    })))

  it.effect("refuses what it can't record, and records nothing", () =>
    withEnv(Effect.gen(function*() {
      const refused = yield* Effect.forEach([
        { subjects: ["vault:tasks/a.md"], decision: "told", until: "2026-12-01T09:00:00-05:00" },
        { subjects: ["vault:tasks/a.md"], decision: "held", until: "2026-12-01T09:00:00" },
        { subjects: ["not a subject"], decision: "told" },
        { subjects: [], decision: "told" },
        { subjects: ["vault:tasks/a.md"], decision: "forgot" }
      ], (input) => Effect.flip(Tools.decide(chat, input)))

      expect(refused.map((error) => error._tag)).toEqual(Array.from({ length: 5 }, () => "DecisionRefused"))
      expect(yield* DecisionFiles.all()).toEqual([])
    })))
})

const told = (subject: string) => Tools.decide(chat, { subjects: [subject], decision: "told" })

describe("Tools.decide, after they were told", () => {
  it.effect("won't hold a subject they were told about when nothing new has arrived on it", () =>
    withEnv(Effect.gen(function*() {
      yield* TestClock.setTime(Date.parse("2026-12-11T15:01:00Z"))
      yield* told("vault:tasks/rent.md")

      const refused = yield* Effect.flip(Tools.decide(chat, { subjects: ["vault:tasks/rent.md"], decision: "held" }))

      expect(refused.message).toContain("already told about vault:tasks/rent.md")
      expect(refused.message).toContain("10:01 AM EST")
      expect((yield* decided).map((entry) => entry.disposition._tag)).toEqual(["Told"])
    })))

  it.effect("holds it again once something new arrives on it, or when it's held until a set time", () =>
    withEnv(Effect.gen(function*() {
      yield* told("vault:tasks/rent.md")
      yield* told("gmail:me@example.com/1")
      yield* TestClock.adjust("1 second")
      yield* DecisionFiles.append(Decision.arrivals([{
        id: Signal.Id.make("1-a"),
        kind: Kind.Kind.make("ontology/remind"),
        subject: Signal.Subject.make("vault:tasks/rent.md"),
        at: Time.EpochMillis.make(yield* Clock.currentTimeMillis)
      }]))
      yield* TestClock.adjust("1 second")
      yield* Tools.decide(chat, { subjects: ["vault:tasks/rent.md"], decision: "held" })
      yield* Tools.decide(chat, {
        subjects: ["gmail:me@example.com/1"],
        decision: "held",
        until: "2026-12-01T09:00:00-05:00"
      })

      expect((yield* decided).map((entry) => entry.disposition._tag)).toEqual(["Told", "Told", "Held", "Held"])
    })))
})

describe("Tools.held", () => {
  it.effect("lists what's held, omits future-until holds until due, and drops a subject once it's decided again", () =>
    withEnv(Effect.gen(function*() {
      yield* TestClock.setTime(Date.parse("2026-12-11T15:01:00Z"))
      expect(yield* Tools.held()).toBe("Nothing is held.")

      yield* Tools.decide(chat, { subjects: ["vault:tasks/a.md", "gmail:me@example.com/1"], decision: "held" })
      yield* Tools.decide(chat, {
        subjects: ["gmail:me@example.com/later"],
        decision: "held",
        until: "2027-02-05T10:00:00-05:00"
      })
      yield* Tools.decide(chat, { subjects: ["gmail:me@example.com/1"], decision: "told" })

      const beforeDue = yield* Tools.held()

      expect(beforeDue).toContain("vault:tasks/a.md: held it for later")
      expect(beforeDue).toContain("10:01 AM EST")
      expect(beforeDue).not.toContain("gmail:me@example.com/1")
      expect(beforeDue).not.toContain("gmail:me@example.com/later")

      yield* TestClock.setTime(Date.parse("2027-02-05T15:00:00Z"))

      const whenDue = yield* Tools.held()

      expect(whenDue).toContain("gmail:me@example.com/later: held it until")
      expect(whenDue).toContain("Fri, Feb 5, 2027")
    })))
})
