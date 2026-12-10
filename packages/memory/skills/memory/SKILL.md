---
name: memory
description: Set up and configure @eld/memory, the compact character-capped user profile and assistant notes loaded into every session prompt. Use when the person wants to add persistent memory to sessions or asks where memory is stored.
---

# Memory

`@eld/memory` gives sessions a `memory` tool backed by two small, character-capped files under `~/.eld/memory/` (or
`$ELD_HOME/memory/`):

- `USER.md` (1,375 chars): who the person is — name, role, preferences, style.
- `MEMORY.md` (2,200 chars): durable notes for the assistant — environment, conventions, tool quirks, lessons.

Both files are injected into the system prompt at session start and shared across every session that loads the
extension. When a file fills up, the tool refuses new entries until old ones are pruned or shortened in the same call.
Secret-shaped values (API keys, tokens, private keys) are refused automatically.

## Setup

Add `/path/to/eld/packages/memory/src/extension.ts` to `extensions` on every session that should read and update
memory (typically `main`, `imessage` and `proactive`, leaving narrow isolated sessions like `dream` without it):

```json
{
  "sessions": {
    "main": {
      "extensions": ["/path/to/eld/packages/memory/src/extension.ts"]
    },
    "imessage": {
      "extensions": ["/path/to/eld/packages/memory/src/extension.ts"]
    },
    "proactive": {
      "extensions": ["/path/to/eld/packages/memory/src/extension.ts"]
    }
  }
}
```

No secrets, sensors or jobs are needed, and sessions do not need to load this skill at runtime — the `memory` tool's own
description teaches the model how to use it.

## Shared group chat sessions

For sessions shared with other people (such as group chats), load `/path/to/eld/packages/memory/src/group.ts` instead of
`extension.ts` on the group session and attach it to a listener via `groupSession`. `eld` sets each group chat's
workspace `cwd` automatically under `~/.eld/workspaces/<thread>`:

```json
{
  "sessions": {
    "imessage-group": {
      "isolated": true,
      "extensions": ["/path/to/eld/packages/memory/src/group.ts"]
    }
  },
  "packages": {
    "bluebubbles": {
      "module": "/path/to/eld/packages/bluebubbles/src/eld.ts",
      "config": {
        "session": "imessage",
        "groupSession": "imessage-group"
      }
    }
  }
}
```

- At session start, `group.ts` reads the owner's global `USER.md` and `MEMORY.md` from `~/.eld/memory/` as **read-only**
  context, alongside the group chat workspace's own `MEMORY.md` (2,200 chars).
- The `memory` tool it registers writes **only** to the workspace's `MEMORY.md` — it can never modify the owner's
  global `USER.md` or `MEMORY.md`.
- Workspace memory uses the same `§` entry format, 2,200-char budget, atomic file locking, and automatic secret refusal.

## Verify

1. Run `eld check` to confirm the extension loads without errors.
2. Run `eld inspect` to confirm the expected sessions list `@eld/memory`.
3. If you changed a session used by a listener, run `eld restart`.
