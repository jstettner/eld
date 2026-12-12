import type { InlineExtension } from "@earendil-works/pi-coding-agent"
import { NodeServices } from "@effect/platform-node"
import { DateTime, Layer, Option, Record } from "effect"
import { Type } from "typebox"
import type * as Environment from "../Environment/Environment.ts"
import * as Extension from "../Extension.ts"
import { Home } from "../Home.ts"
import type * as Settings from "../Settings/Settings.ts"
import * as Time from "../Time.ts"
import * as Tools from "./Tools.ts"

const HELD =
  "List the subjects held for the next brief (or whose `until` time has arrived). Subjects held until a future time wake on their own and aren't listed here. Record a new decision for each one you deal with."

export const extension = (
  run: Environment.Run,
  home: Home["Service"],
  person: Settings.Person
): InlineExtension => ({
  name: "eld-decisions",
  hidden: true,
  factory: (pi) => {
    const zone = Time.resolveZone(Option.fromNullishOr(person.zone))

    const runtime = Extension.runtime(
      pi,
      Layer.succeed(Home, home).pipe(
        Layer.provideMerge(DateTime.layerCurrentZone(zone)),
        Layer.provideMerge(NodeServices.layer)
      )
    )

    pi.registerTool({
      name: "decide",
      label: "Decide",
      description: Tools.describeDecide(),
      parameters: Type.Object({
        subjects: Type.Array(Type.String({ description: "A subject, such as gmail:account/id" }), { minItems: 1 }),
        decision: Type.Union(Record.keys(Tools.choices).map((name) => Type.Literal(name))),
        until: Type.Optional(
          Type.String({ description: "For `held`: when to wake you about it again, with a zone offset" })
        )
      }),
      async execute(_id, params) {
        await runtime.runPromise(Tools.decide(run, params))

        return { content: [{ type: "text", text: "Recorded." }], details: undefined }
      }
    })

    pi.registerTool({
      name: "held",
      label: "Held",
      description: HELD,
      parameters: Type.Object({}),
      async execute() {
        return { content: [{ type: "text", text: await runtime.runPromise(Tools.held()) }], details: undefined }
      }
    })
  }
})
