import { NodeSocket, NodeSocketServer } from "@effect/platform-node"
import {
  Clock,
  Context,
  Deferred,
  type Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Predicate,
  Schedule,
  Schema
} from "effect"
import { Rpc, RpcClient, RpcClientError, RpcGroup, RpcSerialization, RpcServer } from "effect/rpc"
import type { Socket } from "effect/socket"
import * as Decision from "./Decision/Decision.ts"
import * as Extension from "./Extension.ts"
import * as FileError from "./FileError.ts"
import { Home } from "./Home.ts"
import * as Packages from "./Packages.ts"
import { File } from "./Paths.ts"
import * as Signal from "./Signal/Signal.ts"
import * as Thread from "./Thread/Thread.ts"
import * as Time from "./Time.ts"

const MAX_FRAME_BYTES = 128 * 1024

const CALL_TIMEOUT = "45 seconds"

const CLIENT_CALL_TIMEOUT = "50 seconds"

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
      Packages.LoadError,
      Packages.NoChannel,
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
    Send: ({ to, text, about }) => Packages.send(Option.fromNullishOr(to), text, about ?? []),
    Status: () => Effect.succeed(current),
    Restart: () => Effect.forkDetach(Effect.sleep("50 millis").pipe(Effect.andThen(onRestart))).pipe(Effect.as(current))
  })

const protocolError = (socket: File, cause: unknown) =>
  new RpcClientError.RpcClientError({
    reason: new RpcClientError.RpcClientDefect({
      message: new RelayError({ socket, reason: new Unreachable({ cause }) }).message,
      cause
    })
  })

export const protocol: Layer.Layer<RpcClient.Protocol, never, Home> = Layer.effect(
  RpcClient.Protocol,
  Effect.gen(function*() {
    const { socket } = yield* Home
    const serialization = RpcSerialization.ndjson

    return yield* RpcClient.Protocol.make((writeResponse) =>
      Effect.succeed({
        send: (clientId, request) =>
          !Predicate.isTagged(request, "Request")
            ? Effect.void
            : Effect.gen(function*() {
              const inner = yield* RpcClient.makeProtocolSocket({ retryPolicy: Schedule.recurs(0) }).pipe(
                Effect.provide(NodeSocket.layerNet({ path: socket })),
                Effect.provideService(RpcSerialization.RpcSerialization, serialization)
              )

              const done = yield* Deferred.make<void, RpcClientError.RpcClientError>()

              yield* inner.run(0, (response) =>
                Predicate.isTagged(response, "ClientProtocolError")
                  ? Deferred.fail(done, protocolError(socket, response.error)).pipe(Effect.asVoid)
                  : writeResponse(clientId, response).pipe(
                    Effect.andThen(
                      Predicate.isTagged(response, "Exit") || Predicate.isTagged(response, "Defect")
                        ? Deferred.succeed(done, undefined).pipe(Effect.asVoid)
                        : Effect.void
                    )
                  )).pipe(Effect.forkScoped)

              yield* inner.send(0, request).pipe(
                Effect.catch((error) => Deferred.fail(done, error)),
                Effect.forkScoped
              )

              yield* Deferred.await(done)
            }).pipe(
              Effect.scoped,
              Effect.catchTag("SocketError", (cause) => Effect.fail(protocolError(socket, cause))),
              Effect.catchTag("RpcClientError", (cause) => Effect.fail(protocolError(socket, cause))),
              Effect.timeoutOrElse({
                duration: CLIENT_CALL_TIMEOUT,
                orElse: () => Effect.fail(protocolError(socket, "timed out"))
              })
            ),
        supportsAck: false,
        supportsTransferables: false,
        codecFor: serialization.codecFor
      })
    )
  })
)

const withClient = <Rpcs extends Rpc.Any, A, E>(
  group: RpcGroup.RpcGroup<Rpcs>,
  use: (
    client: RpcClient.RpcClient<Rpcs, RpcClientError.RpcClientError>
  ) => Effect.Effect<A, E | RpcClientError.RpcClientError>
): Effect.Effect<A, E | RelayError, Home> =>
  Effect.gen(function*() {
    const { socket } = yield* Home
    const unreachable = (cause: unknown) => new RelayError({ socket, reason: new Unreachable({ cause }) })

    return yield* Effect.flatMap(RpcClient.make(group), use).pipe(
      Effect.scoped,
      Effect.provide(clientLayer(socket)),
      Effect.catchIf(
        (error): error is RpcClientError.RpcClientError | Socket.SocketError =>
          Predicate.isTagged(error, "RpcClientError") || Predicate.isTagged(error, "SocketError"),
        (cause) => Effect.fail(unreachable(cause))
      )
    )
  })

export const status = Effect.fn("Relay.status")(function*() {
  const { socket } = yield* Home
  const unreachable = (cause: unknown) => new RelayError({ socket, reason: new Unreachable({ cause }) })

  return yield* withClient(Rpcs, (client) => client.Status()).pipe(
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

  const packageRpcs = yield* Packages.rpcs()
  const allRpcs = Rpcs.merge(...packageRpcs.map((entry) => entry.group))
  const coreHandlers = yield* Layer.build(handlers(current, onRestart))
  const extraHandlers = yield* Effect.forEach(packageRpcs, (entry) => entry.handlers)

  const protocolLayer = RpcServer.layerProtocolSocketServer.pipe(
    Layer.provide(NodeSocketServer.layer({ path: socket })),
    Layer.provide(RpcSerialization.layerNdjsonWith({ maxBufferSize: MAX_FRAME_BYTES }))
  )

  yield* fs.remove(socket, { force: true }).pipe(Effect.mapError(notServed))

  const protocolContext = yield* Layer.build(protocolLayer).pipe(Effect.mapError(notServed))

  yield* RpcServer.make(allRpcs, {
    onRequest: (effect, request) =>
      request.tag.includes("/")
        ? effect.pipe(
          Effect.timeoutOrElse({
            duration: CALL_TIMEOUT,
            orElse: () => Effect.die(`${request.tag} timed out in eld's daemon`)
          })
        )
        : effect
  }).pipe(Effect.provide(Context.mergeAll(coreHandlers, ...extraHandlers, protocolContext)), Effect.forkScoped)

  yield* fs.chmod(socket, 0o600).pipe(Effect.mapError(notServed))
})

export const send = Effect.fn("Relay.send")(function*(
  to: Option.Option<Extension.Recipient>,
  text: Thread.Text,
  about: ReadonlyArray<Signal.Subject>
) {
  yield* withClient(Rpcs, (client) => client.Send({ to: Option.getOrUndefined(to), text, about }))
})

const requestRestart = Effect.fn("Relay.requestRestart")(function*() {
  const { socket } = yield* Home
  const unreachable = (cause: unknown) => new RelayError({ socket, reason: new Unreachable({ cause }) })

  return yield* withClient(Rpcs, (client) => client.Restart()).pipe(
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
