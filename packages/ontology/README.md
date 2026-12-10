# @eld/ontology

A vault of plain markdown notes about a person's world (people, companies, topics, tasks), kept in `~/ontology`
in eld's account, and a nightly **dream** that tidies it.

## The vault

Load the `ontology` skill in any session that should read and write the vault:

```json
"skills": ["/opt/eld/packages/ontology/skills/ontology"]
```

`~/ontology` should be a git repository; the dream works on a branch of it.

## Reminders

Sessions that edit the vault should also load `src/reminders.ts`. After each run it reads the `Remind:` lines in
`tasks/` and keeps one timer per task: an `ontology/remind` signal (`data.path`, the task's note) due at that time.
Moving a `Remind:` moves its timer, clearing it cancels it, and an unchanged one doesn't fire again. On its first run
it ignores reminders already past, so installing it doesn't fire old ones. `signals/remind.md` is the guide for the
jobs it wakes.

```json
"extensions": ["/opt/eld/packages/ontology/src/reminders.ts"]
```

You can configure optional settings under `packages.ontology.config` in `eld.json`:

```json
"packages": {
  "ontology": {
    "config": {
      "maxBashNotes": 20
    }
  }
}
```

`maxBashNotes` caps how many matched vault notes receive a `[Graph: …]` footer on a single `bash` read (defaults to
`20`; set to `0` to disable `bash` graph footers).

## The nightly dream

The dream reviews the vault and proposes fixes on a branch, `dream/<run>`, with a report and patch in
`~/.eld/dream/<run>/`. It never changes the vault's `main`: the person reviews the patch and applies it or not.

It needs a session of its own. It has no `bash`, and its file tools are limited to that night's folder by the
extension's guard; git happens only inside `dream_start` and `dream_finish`:

```json
"dream": {
  "model": "openai-codex/gpt-6.2-astra",
  "thinking": "high",
  "tools": ["read", "edit", "write", "grep", "find", "ls", "dream_start", "dream_delete", "dream_finish"],
  "skills": ["/opt/eld/packages/ontology/skills/ontology", "/opt/eld/packages/ontology/skills/ontology-dream"],
  "extensions": ["/opt/eld/packages/ontology/src/extension.ts"]
}
```

And a job, `~/.eld/jobs/ontology-dream.md`:

```markdown
---
cron: "0 3 * * *"
session: dream
fresh: true
---

Run tonight's ontology dream, following the ontology-dream skill.
```

## Judging a model

`bun run eval` runs behavioral eval suites (`ontology`, `proactive`, `graph`, `dream`) against a synthetic vault
(`eval/vault/`), checking vault notes, graph traversal, reminders, and dream patches:

```sh
bun run eval ontology --runs 2
bun run eval proactive --model ollama/inkling-2-mini:latest --thinking high --only reminder
bun run eval graph --model qwen4-local/qwen4-35b-a3b --thinking high
bun run eval dream --model qwen4-local/qwen4-35b-a3b --thinking high
```

Pass the model and `--thinking` level the session uses in `eld.json` to judge what it would do. A scenario can replay
earlier turns of a conversation before the message it judges, since a reply to a follow-up ("i'm interested in doing
this eventually") can go wrong where the same request in one message doesn't.

It runs from the account whose pi login has the model, and calls the model for real.
