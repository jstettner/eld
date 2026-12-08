import { describe, expect, it } from "@effect/vitest"
import * as Graph from "@eld/ontology/Graph"
import { Schema } from "effect"
import { Settings, Thread, Time } from "eld"
import * as Eval from "../ontology/Eval.ts"
import * as GraphEval from "../ontology/GraphEval.ts"

const vault = (files: Readonly<Record<string, string>>) => Schema.decodeSync(Eval.Snapshot)(files)

const why = Eval.Why.make("w")

const outcome: GraphEval.Outcome = {
  before: vault({ "topics/Take-home exercise.md": "# Take-home exercise\n" }),
  after: vault({
    "topics/Take-home exercise.md": "# Take-home exercise\n",
    "topics/Hollow Knight.md": "---\ncreated: 2026-11-23 18:01\naliases: []\n---\nTags: [[gaming]]\n\n# Hollow Knight\n"
  }),
  window: {
    from: GraphEval.at,
    to: Time.EpochMillis.make(GraphEval.at + 60_000)
  },
  tools: [Settings.ToolName.make("read")],
  reply: Thread.Reply.make("You still need to update the scoring rubric before Thursday.")
}

describe("GraphEval.judge", () => {
  it("evaluates reply patterns and delegates vault checks", () => {
    expect(
      GraphEval.judge(
        outcome,
        GraphEval.Rule.cases.ReplyContains.make({ text: Eval.Pattern.make("scoring rubric"), why })
      )._tag
    ).toBe("Passed")
    expect(
      GraphEval.judge(
        outcome,
        GraphEval.Rule.cases.ReplyLacks.make({ text: Eval.Pattern.make("nothing open"), why })
      )._tag
    ).toBe("Passed")
    expect(
      GraphEval.judge(
        outcome,
        GraphEval.Rule.cases.Vault.make({
          check: Eval.Check.cases.Contains.make({
            path: Eval.Pattern.make("^topics/Hollow Knight\\.md$"),
            text: Eval.Pattern.make("\\[\\[gaming\\]\\]"),
            why
          })
        })
      )._tag
    ).toBe("Passed")
  })
})

const cmd = (value: string) => Graph.ShellCommand.make(value)

describe("GraphEval.classifyBash & metricsOf", () => {
  it("distinguishes bash vault file reads from rg searches and non-read commands", () => {
    expect(GraphEval.classifyBash(cmd("cat ~/ontology/tasks/\"File Q4 taxes.md\""))._tag).toBe("VaultRead")
    expect(GraphEval.classifyBash(cmd("cd ~/ontology && sed -n 1,40p companies/ShipBob.md"))._tag).toBe("VaultRead")
    expect(GraphEval.classifyBash(cmd("cd ~/ontology/tasks && for f in \"a.md\"; do cat \"$f\"; done"))._tag).toBe(
      "VaultRead"
    )
    expect(GraphEval.classifyBash(cmd("rg -il \"gateway\" ~/ontology | head -20"))._tag).toBe("VaultSearch")
    expect(GraphEval.classifyBash(cmd("ls ~/ontology/events/ | tail -10"))._tag).toBe("Other")
    expect(GraphEval.classifyBash(cmd("git status"))._tag).toBe("Other")
  })

  it("summarizes turns, vault reads, graph hits, and bash reads", () => {
    const metrics = GraphEval.metricsOf([
      GraphEval.TraceEvent.cases.Turn.make({}),
      GraphEval.TraceEvent.cases.Bash.make({ command: cmd("rg -il \"security\" ~/ontology | head"), hasGraph: false }),
      GraphEval.TraceEvent.cases.Turn.make({}),
      GraphEval.TraceEvent.cases.ReadVault.make({ hasGraph: true }),
      GraphEval.TraceEvent.cases.ReadVault.make({ hasGraph: false }),
      GraphEval.TraceEvent.cases.Bash.make({ command: cmd("cd ~/ontology && head -20 tasks/A.md"), hasGraph: true })
    ])

    expect(metrics).toEqual({
      turns: 2,
      vaultReads: 2,
      graphHits: 1,
      bashReads: 1,
      bashGraphHits: 1,
      bashSearches: 1
    })
  })
})
