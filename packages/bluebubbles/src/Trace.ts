import { Array, Clock, Effect, Fiber, Option, Queue, Schema } from "effect"
import { type Settings, Thread, Time } from "eld"
import type { Directory } from "eld/Paths"
import { basename, relative, resolve } from "node:path"

export const Text = Schema.NonEmptyString.pipe(Schema.brand("TraceText"))

export type Text = typeof Text.Type

const Millis = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand("TraceMillis"))

type Millis = typeof Millis.Type

const Label = Schema.NonEmptyString.pipe(Schema.brand("TraceLabel"))

type Label = typeof Label.Type

const Item = Schema.NonEmptyString.pipe(Schema.brand("TraceItem"))

type Item = typeof Item.Type

const Entry = Schema.Struct({
  label: Label,
  item: Schema.optional(Item)
}).annotate({ identifier: "TraceEntry" })

type Entry = typeof Entry.Type

const Signal = Schema.TaggedUnion({
  Event: { event: Thread.TurnEvent },
  Done: {}
}).annotate({ identifier: "TraceSignal" })

type Signal = typeof Signal.Type

interface Pending {
  readonly id: Thread.CallId
  readonly entry: Entry
}

interface State {
  readonly pending: ReadonlyArray<Pending>
  readonly firstPendingAt: Option.Option<Time.EpochMillis>
  readonly lastFlushedAt: Option.Option<Time.EpochMillis>
}

interface Policy {
  readonly initialDelay: Millis
  readonly settle: Millis
  readonly cooldown: Millis
}

const defaultPolicy: Policy = {
  initialDelay: Millis.make(3_000),
  settle: Millis.make(1_500),
  cooldown: Millis.make(9_000)
}

const empty: State = {
  pending: [],
  firstPendingAt: Option.none(),
  lastFlushedAt: Option.none()
}

const RawText = Schema.NonEmptyString.pipe(Schema.brand("RawToolField"))

const RawString = Schema.String.pipe(Schema.brand("RawToolString"))

const decodePath = Schema.decodeUnknownOption(Schema.Struct({ path: RawText }))

const decodeCommand = Schema.decodeUnknownOption(Schema.Struct({ command: RawText }))

const decodeTarget = Schema.decodeUnknownOption(Schema.Struct({ target: RawText }))

const decodeQuery = Schema.decodeUnknownOption(
  Schema.Struct({
    query: Schema.optional(RawString),
    queries: Schema.optional(Schema.Array(RawString)),
    claim: Schema.optional(RawString)
  })
)

const decodeUrl = Schema.decodeUnknownOption(
  Schema.Struct({
    url: Schema.optional(RawString),
    urls: Schema.optional(Schema.Array(RawString))
  })
)

const MAX_TEXT = 48

const MAX_ITEMS = 3

const truncate = (raw: string, max: number): string => {
  const clean = raw.replace(/\s+/g, " ").trim()

  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean
}

const isSkillPath = (resolved: string): boolean =>
  basename(resolved) === "SKILL.md" || /(?:^|\/)skills\//.test(resolved)

const displayPath = (resolved: string, cwd: Directory): string => {
  const rel = relative(cwd, resolved)

  return rel === "" ? "." : !rel.startsWith("..") && !rel.startsWith("/") ? rel : resolved
}

const hostOf = (raw: string): Option.Option<Item> => {
  try {
    const host = new URL(raw).hostname.replace(/^www\./, "")

    return host === "" ? Option.none() : Option.some(Item.make(host))
  } catch {
    return Option.none()
  }
}

const firstLine = (raw: string): string => raw.split("\n").map((line) => line.trim()).find((line) => line !== "") ?? ""

const nonEmpty = (value: Option.Option<string>): Option.Option<string> =>
  Option.filter(value, (each) => each.trim() !== "")

const firstNonEmpty = (values: ReadonlyArray<string>): Option.Option<string> =>
  Array.findFirst(values, (each) => each.trim() !== "")

const extractItem = (input: Thread.ToolInput, cwd: Directory): Option.Option<Item> =>
  Option.firstSomeOf([
    Option.map(decodePath(input), ({ path }) => Item.make(displayPath(resolve(cwd, path), cwd))),
    Option.flatMap(decodeCommand(input), ({ command }) => {
      const shown = truncate(firstLine(command), MAX_TEXT)

      return shown === "" ? Option.none() : Option.some(Item.make(shown))
    }),
    Option.flatMap(decodeQuery(input), ({ queries, query, claim }) =>
      Option.flatMap(
        Option.firstSomeOf([
          firstNonEmpty(queries ?? []),
          nonEmpty(Option.fromNullishOr(query)),
          nonEmpty(Option.fromNullishOr(claim))
        ]),
        (raw) => {
          const shown = truncate(raw, MAX_TEXT)

          return shown === "" ? Option.none() : Option.some(Item.make(`"${shown}"`))
        }
      )),
    Option.flatMap(
      decodeUrl(input),
      ({ urls, url }) =>
        Option.flatMap(
          Option.firstSomeOf([firstNonEmpty(urls ?? []), nonEmpty(Option.fromNullishOr(url))]),
          hostOf
        )
    ),
    Option.flatMap(decodeTarget(input), ({ target }) => {
      const shown = truncate(target, MAX_TEXT)

      return shown === "" ? Option.none() : Option.some(Item.make(shown))
    })
  ])

const describe = (tool: Settings.ToolName, input: Thread.ToolInput, cwd: Directory): Option.Option<Entry> => {
  if (tool === "read") {
    const path = decodePath(input)

    if (Option.isSome(path) && isSkillPath(resolve(cwd, path.value.path))) return Option.none()
  }

  const item = extractItem(input, cwd)

  if (tool === "bash" && Option.isSome(item)) {
    return Option.some({ label: Label.make(item.value), item: undefined })
  }

  return Option.some({
    label: Label.make(tool.replace(/_/g, " ")),
    item: Option.getOrUndefined(item)
  })
}

const summarize = (items: ReadonlyArray<string>, limit: number): string =>
  items.length <= limit ? items.join(", ") : `${items.slice(0, limit).join(", ")} (+${items.length - limit} more)`

const format = (entries: ReadonlyArray<Entry>): Option.Option<Text> => {
  const labels = Array.dedupe(entries.map((each) => each.label))

  const lines = labels.map((label) => {
    const items = Array.dedupe(
      entries.flatMap((each) => (each.label === label && each.item !== undefined ? [each.item] : []))
    )

    return items.length === 0 ? `> ${label}` : `> ${label} ${summarize(items, MAX_ITEMS)}`
  })

  return lines.length === 0 ? Option.none() : Option.some(Text.make(lines.join("\n")))
}

const record = (state: State, event: Thread.TurnEvent, cwd: Directory, now: Time.EpochMillis): State =>
  Thread.TurnEvent.match(event, {
    ToolStarted: ({ id, tool, input }) =>
      Option.match(describe(tool, input, cwd), {
        onNone: () => state,
        onSome: (next) => ({
          ...state,
          pending: [...state.pending, { id, entry: next }],
          firstPendingAt: Option.orElse(state.firstPendingAt, () => Option.some(now))
        })
      }),
    ToolEnded: ({ id, ok }) => {
      if (ok) return state

      const remaining = state.pending.filter((each) => each.id !== id)

      return {
        ...state,
        pending: remaining,
        firstPendingAt: remaining.length === 0 ? Option.none() : state.firstPendingAt
      }
    }
  })

const nextFlushAt = (state: State, policy: Policy): Option.Option<Time.EpochMillis> => {
  if (state.pending.length === 0 || Option.isNone(state.firstPendingAt)) return Option.none()

  const first = state.firstPendingAt.value

  return Option.some(
    Option.match(state.lastFlushedAt, {
      onNone: () => Time.EpochMillis.make(first + policy.initialDelay),
      onSome: (last) => Time.EpochMillis.make(Math.max(last + policy.cooldown, first + policy.settle))
    })
  )
}

const flush = (state: State, now: Time.EpochMillis) => ({
  state: { pending: [], firstPendingAt: Option.none(), lastFlushedAt: Option.some(now) },
  text: format(state.pending.map((each) => each.entry))
})

const finish = (state: State): Option.Option<Text> => format(state.pending.map((each) => each.entry))

export const watch = Effect.fn("Trace.watch")(function*(
  cwd: Directory,
  send: (text: Text) => Effect.Effect<void>
) {
  const signals = yield* Queue.unbounded<Signal>()

  const loop = Effect.gen(function*() {
    let state = empty

    while (true) {
      const now = Time.EpochMillis.make(yield* Clock.currentTimeMillis)
      const nextAt = nextFlushAt(state, defaultPolicy)

      const arrived = yield* Option.match(nextAt, {
        onNone: () => Queue.take(signals).pipe(Effect.asSome),
        onSome: (at) => {
          const wait = Math.max(0, at - now)

          return wait === 0
            ? Queue.poll(signals)
            : Queue.take(signals).pipe(Effect.timeoutOption(`${wait} millis`))
        }
      })

      if (Option.isNone(arrived)) {
        const flushed = flush(state, Time.EpochMillis.make(yield* Clock.currentTimeMillis))

        state = flushed.state

        if (Option.isSome(flushed.text)) yield* send(flushed.text.value)

        continue
      }

      if (Signal.guards.Done(arrived.value)) return state

      state = record(state, arrived.value.event, cwd, Time.EpochMillis.make(yield* Clock.currentTimeMillis))
    }
  })

  const fiber = yield* Effect.forkScoped(loop)

  const observe: Thread.TurnObserver = (event) => {
    Queue.offerUnsafe(signals, Signal.cases.Event.make({ event }))
  }

  const drain = Effect.fn("Trace.drain")(function*() {
    yield* Queue.offer(signals, Signal.cases.Done.make({}))

    return yield* Fiber.join(fiber)
  })

  const complete = Effect.fn("Trace.finish")(function*() {
    const leftover = finish(yield* drain())

    if (Option.isSome(leftover)) yield* send(leftover.value)
  })

  const discard = Effect.fn("Trace.discard")(function*() {
    yield* drain()
  })

  return { observe, finish: complete(), discard: discard() }
})
