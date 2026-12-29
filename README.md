<div align="center">

<pre>
                                     ██        ██
████████████████████      ▄██████▄   ██   ▄██████
                         ██▀    ▀██  ██  ██▀   ██
████████    ████████     ██████████  ██  ██    ██
                         ██▄         ██  ██▄   ██
████████████████████      ▀██████▀   ██   ▀██████</pre>

<p><em>a sovereign personal agent on your metal</em></p>
<p><em>plays nice with local models</em></p>
<p><em>enjoys long walks on the beach</em></p>

</div>

**eld** is to personal agents what [pi](https://github.com/earendil-works/pi-coding-agent) is to coding agents: a small core that does very little on its own, extended by packages.

The eld runtime spawns pi sessions that wake on a schedule, on signals from the outside world, or when someone texts you.

State is plain files in `~/.eld`. Every session loads _only_ what `eld.json` lists (model, thinking level, tools, skills, extensions, and MCP servers), keeping prompts lean enough for small local models alongside frontier ones. Logs never record message content. Secrets stay out of your config and out of your backups.

<p align="center">
  <img src="docs/terminal.png" alt="eld interactive terminal" width="840" />
</p>

## What it actually does

Ask your eld. It ships with a skill and is self-aware much like pi.

<p align="center">
  <img src="docs/inspect.png" alt="eld check and eld inspect" width="840" />
</p>

## Packages

The core imports none of these. `eld.json` decides what loads. Drop any of them, or point `eld.json` at your own pi extension, skill, listener, or sensor anywhere on disk.

| Package                                            | What it ships                                                                                                                                                                                                                    |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`eld`](packages/eld)                              | The CLI, `launchd` daemon, job/signal runner, `decide`/`held` tools, secrets, `eld` skill, and terminal style.                                                                                                                   |
| [`@eld/sdk`](packages/sdk)                         | Publishable extension SDK (`Extension.sensor`, `Extension.config`, `Extension.storage`, `Extension.runtime`, `Home`, `SecretsFile`, `Redaction`, and signal schemas) for external repositories.                                  |
| [`@eld/apple-reminders`](packages/apple-reminders) | Apple Reminders via macOS EventKit: allowlisted-list tools (`reminders_*`), `eld-apple-reminders` CLI, skill, and sensor (`apple-reminders/completed`, `apple-reminders/added`, `apple-reminders/updated`).                      |
| [`@eld/backup`](packages/backup)                   | Scheduled git backups (`packages.backup`), `eld-backup` CLI (`run`, `status`, `export`, `import`), secret redaction, and backup skill.                                                                                           |
| [`@eld/bluebubbles`](packages/bluebubbles)         | iMessage listener via BlueBubbles Server, allowlisted threads, `send_message` tool, and an Apple Shortcuts send fallback.                                                                                                        |
| [`@eld/google`](packages/google)                   | `eld-google` CLI, skill, and sensor for Gmail + Calendar (`google/mail`, `google/calendar`, `google/upcoming`, `google/ended`).                                                                                                  |
| [`@eld/memory`](packages/memory)                   | Compact, character-capped `user` and `memory` files in every prompt; if it fills up, the agent has to prune before adding.                                                                                                       |
| [`@eld/ontology`](packages/ontology)               | A batteries-included memory system backed by a plain markdown vault in git (`~/ontology`), task reminders (`ontology/remind`), evals, and a nightly `dream` that proposes fixes on a branch instead of silently touching `main`. |

## Running it

Needs Node `>= 22.19` (runs `.ts` directly, no build step), [Bun](https://bun.sh) for installing the workspace, and a working `pi` login (`~/.pi/agent`). Background service install uses macOS `launchd`; `eld start` runs in the foreground anywhere Node does.

```sh
git clone git@github.com:jstettner/eld.git
cd eld
bun install
```

Put a thin wrapper on your `PATH` (for example `~/.local/bin/eld`):

```sh
#!/bin/sh
exec node /path/to/eld/packages/eld/src/bin.ts "$@"
```

Create `~/.eld/eld.json` (or point `ELD_HOME` wherever you want):

```json
{
  "person": { "name": "Rosa Alvarez", "zone": "America/New_York" },
  "sessions": {
    "main": {
      "model": "anthropic/claude-opus-4-6",
      "thinking": "medium",
      "extensions": ["/path/to/eld/packages/memory/src/extension.ts"]
    },
    "proactive": {
      "extends": "main",
      "model": "google/gemini-neon"
    }
  }
}
```

Add a job in `~/.eld/jobs/morning.md`:

```markdown
---
cron: "0 8 * * *"
session: proactive
---

Check what's held and what's due today. Keep it short.
```

Check it, open the terminal, or hand it to `launchd`:

```sh
eld check     # validate eld.json, jobs, skills, and extensions
eld           # open the main session in your terminal
eld install   # run the daemon as a launchd service in this login session
```

eld runs fine in your own account. If you want a tighter blast radius, give it its own macOS user and keep this checkout read-only to it.

## Commands

```text
eld                             open the main session in the terminal
eld-pi [pi-args...]             run pi wrapped with an eld.json session (ELD_SESSION, default main)
eld check                       validate eld.json, jobs, skills, and extensions
eld inspect [session]           show runtime vs. local config (overall or one session)
eld jobs                        list jobs and when each runs next
eld run <job>                   run a job right now, ignoring its schedule
eld send [--to <who>] <text>    send through eld's channel package, no model involved
eld start | status | restart    run in foreground, check daemon, or restart via eld.sock
eld install | uninstall         install or remove the macOS launchd service
eld secret set|list|remove      store tokens outside eld.json (mode 600)
```

## Hygiene

- **Secrets.** Passwords and OAuth tokens live in `~/.eld/secrets.json` (`0600`) and are referenced in `eld.json` as `{ "secret": "name" }`. The agent is told never to read `secrets.json`, and backups never include it.
- **Logs.** `~/.eld/eld.log` records lifecycle events (jobs started/finished, texts received, errors), never prompts, replies, or tool output. Transcripts stay in pi's session files.
- **Backups.** Optional via `@eld/backup` (`packages/backup`): point `packages.backup.config` at a private git repo with a fine-grained token and a branch ruleset that blocks force-pushes and deletions. It backs up `~/.eld`, your pi soul/config, and package-declared folders (like `~/ontology` with its git history) on a schedule, so a bad run can only append history, never erase it.

## Extending it

Any pi extension or skill works as-is. When you need something that runs inside the daemon (like a webhook server or a background poller), write an eld extension (`Extension.make` for listeners, `Extension.sensor` for sensors — external repos can import `@eld/sdk` without depending on the daemon):

```ts
import { Extension } from "eld"

export default Extension.make({
  name: "my-channel",
  channel: "Replies are sent as plain text.",
  config: MyConfig,
  run: (config, eld) => /* listen, and call eld.turn({ session, thread, message }) */,
  send: (config, notes, to, text) => /* deliver, then notes.note(session, thread, text) */
})
```

## Hacking on it

Built with TypeScript 7 (`tsgo`), Effect 4, and pi. Runs straight off `.ts` files.

```sh
bun run check          # typecheck (tsc -b)
bun run lint           # oxlint + dprint + knip
bun run test           # full vitest suite
bun run test:affected  # only what your working tree touches
```

Nothing personal lives in this repo. Keep it that way.

## License

[Apache-2.0](LICENSE)
