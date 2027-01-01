import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { Effect, Layer, Option } from "effect"
import { Extension } from "eld"
import { Home } from "eld/Home"
import * as ArchiveFiles from "./ArchiveFiles.ts"
import * as NoteStamps from "./NoteStamps.ts"
import * as ReminderFiles from "./ReminderFiles.ts"
import * as Upkeep from "./Upkeep.ts"
import * as Vault from "./Vault.ts"

export const attach = (pi: ExtensionAPI, homeLayer: Layer.Layer<Home>) => {
  const services = homeLayer.pipe(Layer.provideMerge(NodeServices.layer))
  const runtime = Extension.runtime(pi, services)
  let started = Option.none<NoteStamps.Before>()

  const options = Extension.config(Extension.Name.make("ontology"), Upkeep.Options).pipe(
    Effect.map(Option.getOrElse((): Upkeep.Options => ({}))),
    Effect.orElseSucceed((): Upkeep.Options => ({})),
    Effect.provide(services)
  )

  Upkeep.watch(pi, Vault.vaultOf.pipe(Effect.provide(services), Effect.orDie), options)

  pi.on("agent_start", async () => {
    await runtime.runPromise(
      Vault.beforeRun().pipe(
        Effect.catch((error) =>
          Effect.logWarning("the vault wasn't checkpointed").pipe(Effect.annotateLogs({ reason: error.message }))
        )
      )
    )
    started = await runtime.runPromise(NoteStamps.before().pipe(Effect.option))
  })

  pi.on("agent_end", async () => {
    const start = started

    started = Option.none()

    await runtime.runPromise(
      Effect.gen(function*() {
        if (Option.isSome(start)) yield* NoteStamps.correct(start.value)
      }).pipe(
        Effect.catch((error) =>
          Effect.logWarning("note stamps weren't checked").pipe(Effect.annotateLogs({ reason: error.message }))
        ),
        Effect.andThen(ReminderFiles.sync()),
        Effect.catch((error) =>
          Effect.logWarning("reminders didn't sync").pipe(Effect.annotateLogs({ reason: error.message }))
        ),
        Effect.andThen(ArchiveFiles.sync()),
        Effect.catch((error) =>
          Effect.logWarning("closed tasks weren't archived").pipe(Effect.annotateLogs({ reason: error.message }))
        ),
        Effect.andThen(Vault.afterRun()),
        Effect.catch((error) =>
          Effect.logWarning("the vault wasn't checkpointed").pipe(Effect.annotateLogs({ reason: error.message }))
        )
      )
    )
  })
}

export default function(pi: ExtensionAPI) {
  attach(pi, Home.layer.pipe(Layer.provide(NodeServices.layer), Layer.orDie))
}
