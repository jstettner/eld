import { Console, Effect, Option, Schema } from "effect"
import { Command, Flag } from "effect/cli"
import { File } from "eld/Paths"
import * as Client from "./Client.ts"
import * as Config from "./Config.ts"
import * as Errors from "./Errors.ts"
import * as Helper from "./Helper.ts"
import * as Wire from "./Wire.ts"

const OpenCount = Schema.Int.pipe(Schema.brand("AppleRemindersOpenCount"))

const ListSummary = Schema.Struct({
  list: Wire.ListName,
  openCount: OpenCount
}).annotate({ identifier: "AppleRemindersListSummary" })

const Verified = Schema.Struct({
  ok: Schema.Literal(true),
  lists: Schema.Array(ListSummary)
}).annotate({ identifier: "AppleRemindersVerified" })

type Verified = typeof Verified.Type

const CombinedListing = Schema.Struct({
  lists: Schema.Array(Wire.ListName),
  reminders: Schema.Array(Wire.Reminder)
}).annotate({ identifier: "AppleRemindersCombinedListing" })

type CombinedListing = typeof CombinedListing.Type

const Built = Schema.Struct({
  helper: File
}).annotate({ identifier: "AppleRemindersBuilt" })

type Built = typeof Built.Type

const decodeListName = Schema.decodeUnknownEffect(Wire.ListName)

const out = (value: Built | Wire.Authorization | Wire.Lists | CombinedListing | Verified) =>
  Console.log(JSON.stringify(value, null, 2))

const build = Command.make(
  "build",
  {},
  Effect.fn(function*() {
    const helper = yield* Helper.configuredPath()

    yield* Helper.build(helper)
    yield* out({ helper })
  })
).pipe(Command.withDescription("Compile and codesign the macOS EventKit helper binary"))

const authorize = Command.make(
  "authorize",
  {},
  Effect.fn(function*() {
    const client = yield* Client.Client

    yield* out(yield* client.authorize)
  })
).pipe(Command.withDescription("Request macOS Reminders access for the helper binary"))

const lists = Command.make(
  "lists",
  {},
  Effect.fn(function*() {
    const client = yield* Client.Client

    yield* out(yield* client.lists)
  })
).pipe(Command.withDescription("Show all macOS Reminders list names"))

const list = Command.make(
  "list",
  {
    list: Flag.String("list").pipe(
      Flag.optional,
      Flag.withDescription("Only read this configured Reminders list")
    ),
    all: Flag.Boolean("all").pipe(Flag.withDefault(false), Flag.withDescription("Include completed reminders"))
  },
  Effect.fn(function*({ list: requested, all }) {
    const config = yield* Config.read()
    const client = yield* Client.Client

    const target = yield* Option.match(requested, {
      onNone: () => Effect.succeed(Option.none<Wire.ListName>()),
      onSome: (raw) =>
        decodeListName(raw).pipe(
          Effect.asSome,
          Effect.mapError((error) =>
            Errors.fail(new Errors.InvalidInput({ detail: Errors.Detail.make(error.message) }))
          )
        )
    })

    const selected = yield* Effect.fromResult(Config.selectLists(config, target))

    const listings = yield* Effect.forEach(selected, (name) =>
      client.list({
        list: name,
        includeCompleted: all ? Wire.IncludeCompleted.make(true) : undefined
      }))

    yield* out({
      lists: selected,
      reminders: listings.flatMap((each) => each.reminders)
    })
  })
).pipe(Command.withDescription("Show reminders on the configured Reminders lists"))

const verify = Command.make(
  "verify",
  {},
  Effect.fn(function*() {
    const config = yield* Config.read()
    const client = yield* Client.Client

    const summaries = yield* Effect.forEach(config.lists, (name) =>
      client.list({ list: name }).pipe(
        Effect.map((listing) => ({
          list: listing.list,
          openCount: OpenCount.make(listing.reminders.filter((reminder) => !reminder.completed).length)
        }))
      ))

    yield* out({ ok: true, lists: summaries })
  })
).pipe(Command.withDescription("Verify config, helper, Reminders access, and the configured lists"))

export const appleReminders = Command.make("eld-apple-reminders").pipe(
  Command.withDescription("Apple Reminders via macOS EventKit for eld. Every command prints JSON."),
  Command.withSubcommands([build, authorize, lists, list, verify])
)
