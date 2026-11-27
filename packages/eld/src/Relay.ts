import { NodeSocket, NodeSocketServer } from "@effect/platform-node"
import { Effect, FileSystem, Layer, Option, Schema } from "effect"
import { Rpc, RpcClient, RpcGroup, RpcSerialization, RpcServer } from "effect/rpc"
import * as Decision from "./Decision/Decision.ts"
import * as Extension from "./Extension.ts"
import * as FileError from "./FileError.ts"
import { Home } from "./Home.ts"
import * as Listeners from "./Listeners.ts"
import { File } from "./Paths.ts"
import * as Signal from "./Signal/Signal.ts"
import * as Thread from "./Thread/Thread.ts"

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

class RelayError extends Schema.TaggedError<RelayError>()("RelayError", {
  socket: File,
  reason: Schema.Union([Unreachable, NotServed])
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
  })
)

const handlers = Rpcs.toLayer({
  Send: ({ to, text, about }) => Listeners.send(Option.fromNullishOr(to), text, about ?? [])
})

export const serve = Effect.fn("Relay.serve")(function*() {
  const fs = yield* FileSystem.FileSystem
  const { socket } = yield* Home
  const notServed = (cause: unknown) => new RelayError({ socket, reason: new NotServed({ cause }) })

  yield* fs.remove(socket, { force: true }).pipe(Effect.mapError(notServed))
  yield* Layer.build(
    RpcServer.layer(Rpcs).pipe(
      Layer.provide(handlers),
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
      Effect.provide(
        RpcClient.layerProtocolSocket().pipe(
          Layer.provide(NodeSocket.layerNet({ path: socket })),
          Layer.provide(RpcSerialization.layerNdjson)
        )
      ),
      Effect.catchTags({ RpcClientError: unreachable, SocketError: unreachable })
    )
})
