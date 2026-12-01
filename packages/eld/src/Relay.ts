import { NodeSocket, NodeSocketServer } from "@effect/platform-node"
import { Clock, type Duration, Effect, FileSystem, Layer, Option, Schedule, Schema } from "effect"
import { Rpc, RpcClient, RpcGroup, RpcSerialization, RpcServer } from "effect/rpc"
import * as Decision from "./Decision/Decision.ts"
import * as Extension from "./Extension.ts"
import * as FileError from "./FileError.ts"
import { Home } from "./Home.ts"
import * as Listeners from "./Listeners.ts"
import { File } from "./Paths.ts"
import * as Signal from "./Signal/Signal.ts"
import * as Thread from "./Thread/Thread.ts"
import * as Time from "./Time.ts"

export const ProcessId = Schema.Int.pipe(Schema.brand("ProcessId"))

export type ProcessId = typeof ProcessId.Type

export const Status = Schema.Struct({
  pid: ProcessId,
  startedAt: Time.EpochMillis
}).annotate({ identifier: "RelayStatus" })

export type Status = typeof Status.Type

export const RestartOutcome = Schema.TaggedUnion({
  Restarted: { previous: Status, current: Status },
  Stopped: { previous: Status }
}).annotate({ identifier: "RelayRestartOutcome" })

export type RestartOutcome = typeof RestartOutcome.Type

class Unreachable extends Schema.TaggedError<Unreachable>()("Unreachable", { cause: Schema.Defect() }) {
  override get message(): string {
    return "has nothing answering, so eld isn't running: start it with `eld start`, or `eld install` to keep it running"
  }
}

class NotServed extends Schema.TaggedError<NotServed>()("NotServed", { cause: Schema.Defect() }) {
  override get message(): string {
    return "can't be listened on"
  }
}

class AlreadyRunning extends Schema.TaggedError<AlreadyRunning>()("AlreadyRunning", {
  pid: ProcessId
}) {
  override get message(): string {
    return `is already served by eld (pid ${this.pid}); use \`eld restart\` to restart it`
  }
}

class RelayError extends Schema.TaggedError<RelayError>()("RelayError", {
  socket: File,
  reason: Schema.Union([Unreachable, NotServed, AlreadyRunning])
}) {
  override get message(): string {
    return `eld's socket ${this.socket} ${this.reason.message}`
  }
}

const Rpcs = RpcGroup.make(
  Rpc.make("Send", {
    payload: {
      to: Schema.optional(Extension.Recipient),
      text: Thread.Text,
      about: Schema.optional(Schema.Array(Signal.Subject))
    },
    error: Schema.Union([
      FileError.FileError,
      Listeners.LoadError,
      Listeners.NoListener,
      Extension.ExtensionError,
      Decision.Repeated
    ])
  }),
  Rpc.make("Status", {
    success: Status
  }),
  Rpc.make("Restart", {
    success: Status
  })
)

const clientLayer = (socket: File) =>
  RpcClient.layerProtocolSocket().pipe(
    Layer.provide(NodeSocket.layerNet({ path: socket })),
    Layer.provide(RpcSerialization.layerNdjson)
  )

const handlers = (current: Status, onRestart: Effect.Effect<void>) =>
  Rpcs.toLayer({
    Send: ({ to, text, about }) => Listeners.send(Option.fromNullishOr(to), text, about ?? []),
    Status: () => Effect.succeed(current),
    Restart: () => Effect.forkDetach(Effect.sleep("50 millis").pipe(Effect.andThen(onRestart))).pipe(Effect.as(current))
  })

export const status = Effect.fn("Relay.status")(function*() {
  const { socket } = yield* Home
  const unreachable = (cause: unknown) => new RelayError({ socket, reason: new Unreachable({ cause }) })

  return yield* Effect.flatMap(RpcClient.make(Rpcs), (client) => client.Status()).pipe(
    Effect.scoped,
    Effect.provide(clientLayer(socket)),
    Effect.catchTags({ RpcClientError: unreachable, SocketError: unreachable }),
    Effect.timeoutOrElse({
      duration: "2 seconds",
      orElse: () => Effect.fail(unreachable("timed out"))
    })
  )
})

export const serve = Effect.fn("Relay.serve")(function*(onRestart: Effect.Effect<void>) {
  const fs = yield* FileSystem.FileSystem
  const { socket } = yield* Home
  const notServed = (cause: unknown) => new RelayError({ socket, reason: new NotServed({ cause }) })

  if (yield* fs.exists(socket).pipe(Effect.orElseSucceed(() => false))) {
    const running = yield* status().pipe(Effect.option)

    if (Option.isSome(running)) {
      return yield* new RelayError({ socket, reason: new AlreadyRunning({ pid: running.value.pid }) })
    }
  }

  const current: Status = {
    pid: ProcessId.make(process.pid),
    startedAt: Time.EpochMillis.make(yield* Clock.currentTimeMillis)
  }

  yield* fs.remove(socket, { force: true }).pipe(Effect.mapError(notServed))
  yield* Layer.build(
    RpcServer.layer(Rpcs).pipe(
      Layer.provide(handlers(current, onRestart)),
      Layer.provide(RpcServer.layerProtocolSocketServer),
      Layer.provide(NodeSocketServer.layer({ path: socket })),
      Layer.provide(RpcSerialization.layerNdjson)
    )
  ).pipe(Effect.mapError(notServed))
  yield* fs.chmod(socket, 0o600).pipe(Effect.mapError(notServed))
})

export const send = Effect.fn("Relay.send")(function*(
  to: Option.Option<Extension.Recipient>,
  text: Thread.Text,
  about: ReadonlyArray<Signal.Subject>
) {
  const { socket } = yield* Home
  const unreachable = (cause: unknown) => new RelayError({ socket, reason: new Unreachable({ cause }) })

  yield* Effect.flatMap(RpcClient.make(Rpcs), (client) => client.Send({ to: Option.getOrUndefined(to), text, about }))
    .pipe(
      Effect.scoped,
      Effect.provide(clientLayer(socket)),
      Effect.catchTags({ RpcClientError: unreachable, SocketError: unreachable })
    )
})

const requestRestart = Effect.fn("Relay.requestRestart")(function*() {
  const { socket } = yield* Home
  const unreachable = (cause: unknown) => new RelayError({ socket, reason: new Unreachable({ cause }) })

  return yield* Effect.flatMap(RpcClient.make(Rpcs), (client) => client.Restart()).pipe(
    Effect.scoped,
    Effect.provide(clientLayer(socket)),
    Effect.catchTags({ RpcClientError: unreachable, SocketError: unreachable }),
    Effect.timeoutOrElse({
      duration: "5 seconds",
      orElse: () => Effect.fail(unreachable("timed out"))
    })
  )
})

const sameInstance = (left: Status, right: Status): boolean =>
  left.pid === right.pid && left.startedAt === right.startedAt

const waitForNew = (previous: Status) =>
  status().pipe(
    Effect.filterOrFail(
      (current) => !sameInstance(current, previous),
      () => previous
    ),
    Effect.retry(Schedule.spaced("250 millis"))
  )

export const restart = Effect.fn("Relay.restart")(function*(timeout: Duration.Input) {
  const previous = yield* requestRestart()
  const current = yield* waitForNew(previous).pipe(Effect.timeoutOption(timeout))

  return Option.match(current, {
    onNone: () => RestartOutcome.cases.Stopped.make({ previous }),
    onSome: (running) => RestartOutcome.cases.Restarted.make({ previous, current: running })
  })
})
