# eld.json

eld's configuration, in eld's home. Unknown fields are refused, so a typo stops eld from loading it rather than
being ignored.

```json
{
  "person": {
    "name": "Rosa Alvarez",
    "zone": "America/New_York"
  },
  "sessions": {
    "main": {
      "extensions": ["/opt/eld/packages/memory/src/extension.ts"],
      "skills": ["/opt/eld/packages/ontology/skills/ontology"],
      "model": "ollama/inkling-2-mini:latest"
    },
    "briefing": {
      "extensions": ["/opt/eld/packages/bluebubbles/src/extension.ts"],
      "model": "openai-codex/gpt-6.2-astra",
      "thinking": "high",
      "tools": ["read", "grep", "find", "ls", "send_message"]
    },
    "imessage": {
      "extends": "main",
      "compactAfterIdle": 120
    }
  },
  "packages": {
    "bluebubbles": {
      "module": "/opt/eld/packages/bluebubbles/src/eld.ts",
      "session": "imessage",
      "config": {
        "password": { "secret": "bluebubbles-password" },
        "allow": ["+15551234567"],
        "owner": "+15551234567"
      }
    },
    "google": {
      "module": "/opt/eld/packages/google/src/eld.ts",
      "config": { "calendars": ["primary"] }
    },
    "ontology": {
      "config": { "maxBashNotes": 20 }
    }
  }
}
```

## Top level

| Key        |                                                                                                                                                                                                                                                                                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `person`   | Who eld works for: `{ "name": "...", "zone": "America/New_York" }`. Every run is told the name (without it, the terminal and chats ask for it) and the time in `zone`; cron jobs without their own `zone` run in it (defaults to the machine's zone).                                                                                                         |
| `sessions` | Named sessions, below.                                                                                                                                                                                                                                                                                                                                        |
| `packages` | Package config and daemon modules keyed by package name. Each entry holds `config` (default `{}`), an optional `module` (a channel extension or sensor that runs in the daemon), and for channels `session` plus optional `groupSession`. Group threads get isolated per-group workspaces under `~/.eld/workspaces/<thread>/`. See [listeners](listeners.md). |
| `backup`   | Where and how often eld backs itself up. See [backup](backup.md).                                                                                                                                                                                                                                                                                             |

## A session

| Key                |                                                                                                                                                                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `extends`          | Optional parent session name from `eld.json`. Inherits its `extensions` and `skills` (deduped, parent first) and its scalar settings unless overridden here.                                                                        |
| `extensions`       | pi extensions to load, as paths. Only these load.                                                                                                                                                                                   |
| `skills`           | Skill folders to load. Only these load, plus eld's own `eld` skill.                                                                                                                                                                 |
| `mcp`              | Set to `true` to connect pi's configured MCP servers from `~/.pi/agent/mcp.json` for this session. Off by default.                                                                                                                  |
| `model`            | `provider/id`, as pi names it (`openai-codex/gpt-6.2-astra`, `ollama/inkling-2-mini:latest`). Defaults to pi's default for the account.                                                                                             |
| `thinking`         | `off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`.                                                                                                                                                                        |
| `tools`            | The tools the session may use, by name. Leave it out for pi's defaults (including `codemode`). A session without `bash` can't run commands.                                                                                         |
| `compactAfterIdle` | Minutes. For a session a listener uses: when a chat has been quiet this long, eld compacts its conversation once (pi summarizes the older part), so the next message starts from a short context and still knows what was going on. |

Relative paths are relative to eld's home. `main` is the session `eld` opens in a terminal; jobs can't use it.

Sessions are the person's, named for what they're for. Some packages need one set up a particular way, such as
ontology's nightly dream, which needs its extension, its skills and a narrow set of tools. The package's README
gives the session and job to add.

The models a session can name are pi's, from the account's pi login and `~/.pi/agent/models.json`. A model eld can't
find fails the run with "pi has no model … for this account".

MCP servers live in pi's `~/.pi/agent/mcp.json`, the same way models live in `~/.pi/agent/models.json`. Sessions with
`"mcp": true` load pi's MCP and `tool_search` extensions; sessions without it connect to no MCP servers.

## When a change takes effect

| Change                                                               | Takes effect                                                 |
| -------------------------------------------------------------------- | ------------------------------------------------------------ |
| A job file, or a session a job uses                                  | The job's next run. Jobs reread both every 30 seconds.       |
| A session a channel uses, or `packages` daemon modules               | After the service restarts.                                  |
| The soul (`~/.pi/agent/APPEND_SYSTEM.md`), skills, extensions' files | The next turn: eld starts a fresh pi session for every turn. |
| Anything the terminal session uses                                   | When `eld` is opened again.                                  |
