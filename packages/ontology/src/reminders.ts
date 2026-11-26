import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { Extension } from "eld"
import { Home } from "eld/Home"
import * as ReminderFiles from "./ReminderFiles.ts"

const services = Home.layer.pipe(Layer.provideMerge(NodeServices.layer))

export default function(pi: ExtensionAPI) {
  const runtime = Extension.runtime(pi, services)

  pi.on("agent_end", async () => {
    await runtime.runPromise(
      ReminderFiles.sync().pipe(
        Effect.catch((error) =>
          Effect.logWarning("reminders didn't sync").pipe(Effect.annotateLogs({ reason: error.message }))
        )
      )
    )
  })
}
