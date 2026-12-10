# Setting up Ontology

`@eld/ontology` keeps a plain-Markdown vault at `~/ontology` (tracked in git), syncs task `Remind:` lines into
`ontology/remind` signals, and can run a nightly **dream** that proposes cleanups on a branch without touching `main`.

## 1. Initialize the vault (`~/ontology`)

Create the folder layout and starter templates, then initialize git (required for both the nightly dream and backups):

```bash
mkdir -p ~/ontology/{archive,companies,events,meetings,people,tags,tasks,templates,topics}
```

Create four starter templates in `~/ontology/templates/` (or copy them from
`packages/ontology/eval/vault/templates/`):

- `Entity.md`: frontmatter (`created`, `aliases: []`), `Tags:`, `# Title`.
- `Meeting.md`: frontmatter, `Tags:`, `Attendees:`, `# Title`.
- `Task.md`: frontmatter, `Tags:`, `Status: open`, `Due:`, `Remind:`, `# Title`.
- `Tag.md`: frontmatter, `# tag`.

Then initialize the git repository with an initial commit:

```bash
git -C ~/ontology init -b main
git -C ~/ontology add -A
git -C ~/ontology commit -m "init ontology vault"
```

`@eld/ontology` declares `~/ontology` in its `package.json`, so `@eld/backup` backs up the vault and its git history
automatically once backups are configured.

## 2. Add the skill and reminders extension to `eld.json`

Every session that reads or writes the vault should load the `ontology` skill, and every session that edits the vault
should also load `src/reminders.ts` (it checkpoints the vault before each run, checks `created` timestamps, and turns
`Remind:` lines in `tasks/` into `ontology/remind` timers):

```json
{
  "packages": {
    "ontology": {
      "config": {
        "maxBashNotes": 20
      }
    }
  },
  "sessions": {
    "main": {
      "skills": ["/path/to/eld/packages/ontology/skills/ontology"],
      "extensions": ["/path/to/eld/packages/ontology/src/reminders.ts"]
    },
    "imessage": {
      "skills": ["/path/to/eld/packages/ontology/skills/ontology"],
      "extensions": ["/path/to/eld/packages/ontology/src/reminders.ts"]
    },
    "proactive": {
      "skills": ["/path/to/eld/packages/ontology/skills/ontology"],
      "extensions": ["/path/to/eld/packages/ontology/src/reminders.ts"]
    }
  }
}
```

To deliver reminders when a `Remind:` time arrives, include `ontology/remind` in a proactive job's `on:` list (for
example `~/.eld/jobs/reminders.md`, on a session that can text the person such as one with `send_message`):

```markdown
---
on: [ontology/remind]
session: proactive
---

Handle the due reminders following the ontology/remind guide.
```

## 3. Add the nightly dream (optional)

The dream runs in its own isolated session with no `bash` tool: `src/extension.ts` restricts file tools to that
night's worktree branch (`dream/<run>`) and writes a reviewable report and patch under `~/.eld/dream/<run>/`.

Add the `dream` session to `eld.json` (use a strong reasoning model):

```json
{
  "sessions": {
    "dream": {
      "model": "anthropic/claude-opus-4-6",
      "thinking": "high",
      "tools": ["read", "edit", "write", "grep", "find", "ls", "dream_start", "dream_finish"],
      "skills": [
        "/path/to/eld/packages/ontology/skills/ontology",
        "/path/to/eld/packages/ontology/skills/ontology-dream"
      ],
      "extensions": ["/path/to/eld/packages/ontology/src/extension.ts"]
    }
  }
}
```

And create `~/.eld/jobs/ontology-dream.md`:

```markdown
---
cron: "0 3 * * *"
session: dream
fresh: true
---

Run tonight's ontology dream, following the ontology-dream skill.
```

## 4. Verify

1. Confirm `git -C ~/ontology status` succeeds cleanly.
2. Run `eld check`.
3. Run `eld restart` (or have the person run `eld install` if the daemon isn't installed yet).
