import { NodeServices } from "@effect/platform-node"
import { Effect, FileSystem, Layer, Path, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { Home } from "eld/Home"
import { Directory, File } from "eld/Paths"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { Auth, Endpoints, Url } from "../src/Auth.ts"

export interface Seen {
  readonly method: string
  readonly path: string
  readonly query: URLSearchParams
  readonly body: string
  readonly authorization: string
}

export type Answer = (seen: Seen) => { readonly status: number; readonly body: unknown }

const bodyOf = (request: IncomingMessage) =>
  new Promise<string>((resolve) => {
    let body = ""
    request.on("data", (chunk: Buffer) => (body += chunk.toString()))
    request.on("end", () => resolve(body))
  })

const Address = Schema.Struct({ port: Schema.Int })

export const fakeGoogle = (answer: Answer) =>
  Effect.acquireRelease(
    Effect.promise(() =>
      new Promise<{ readonly url: string; readonly seen: Array<Seen>; readonly close: () => void }>((resolve) => {
        const seen: Array<Seen> = []

        const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
          const url = new URL(request.url ?? "/", "http://localhost")

          const each: Seen = {
            method: request.method ?? "GET",
            path: url.pathname,
            query: url.searchParams,
            body: await bodyOf(request),
            authorization: request.headers.authorization ?? ""
          }

          seen.push(each)

          const { status, body } = answer(each)

          response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body))
        })

        server.listen(0, "127.0.0.1", () => {
          const { port } = Schema.decodeUnknownSync(Address)(server.address())

          resolve({ url: `http://127.0.0.1:${port}`, seen, close: () => server.close() })
        })
      })
    ),
    (fake) => Effect.sync(fake.close)
  )

export const account = Effect.fn(function*(secrets: Record<string, string>) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* fs.makeTempDirectoryScoped()

  yield* fs.writeFileString(path.join(root, "secrets.json"), JSON.stringify(secrets))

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

export const signedIn = {
  "google-client-id": "client",
  "google-client-secret": "shh",
  "google-refresh-token": "refresh"
}

export const google = (url: string, home: Home["Service"]) =>
  Auth.layer.pipe(
    Layer.provideMerge(
      Layer.succeed(Endpoints, {
        oauth: Url.make(`${url}/token`),
        gmail: Url.make(`${url}/gmail`),
        calendar: Url.make(`${url}/calendar`)
      })
    ),
    Layer.provideMerge(Layer.succeed(Home, home)),
    Layer.provideMerge(NodeServices.layer),
    Layer.provideMerge(FetchHttpClient.layer)
  )

export const token = { status: 200, body: { access_token: "access", expires_in: 3600 } }
