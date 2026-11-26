# @eld/ontology

A vault of plain markdown notes about a person's world (people, companies, topics, tasks), kept in `~/ontology`
in eld's account, and a nightly **dream** that tidies it.

## The vault

Load the `ontology` skill in any session that should read and write the vault:

```json
"skills": ["/opt/eld/packages/ontology/skills/ontology"]
```

`~/ontology` should be a git repository; the dream works on a branch of it.

## The nightly dream

The dream reviews the vault and proposes fixes on a branch, `dream/<run>`, with a report and patch in
`~/.eld/dream/<run>/`. It never changes the vault's `main`: the person reviews the patch and applies it or not.

It needs a session of its own. It has no `bash`, and its file tools are limited to that night's folder by the
extension's guard; git happens only inside `dream_start` and `dream_finish`:

```json
"dream": {
  "model": "openai-codex/gpt-6.2-astra",
  "thinking": "high",
  "tools": ["read", "edit", "write", "grep", "find", "ls", "dream_start", "dream_finish"],
  "skills": ["/opt/eld/packages/ontology/skills/ontology", "/opt/eld/packages/ontology/skills/ontology-dream"],
  "extensions": ["/opt/eld/packages/ontology/src/extension.ts"]
}
```

And a job, `~/.eld/jobs/ontology-dream.md`:

```markdown
---
cron: "0 3 * * *"
session: dream
---

Run tonight's ontology dream, following the ontology-dream skill.
```
