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

## Verify

1. Run `eld check` to confirm the extension loads without errors.
2. Run `eld inspect` to confirm the expected sessions list `@eld/memory`.
3. If you changed a session used by a listener, run `eld restart`.
