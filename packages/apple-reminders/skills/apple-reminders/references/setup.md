# Setting up Apple Reminders

`@eld/apple-reminders` connects eld to allowlisted Apple Reminders lists on macOS through four parts: a compiled Swift
EventKit helper, a pi extension (`src/extension.ts`) with five `reminders_*` tools, the `eld-apple-reminders` CLI, and a
sensor (`src/eld.ts`) that emits signals when items are completed or added.

## 1. Reminders account, helper build, and macOS permission (the person)

Signing into iCloud, sharing lists, compiling the helper, and granting macOS Reminders permission belong to the person —
give them these steps and wait for confirmation rather than trying them yourself:

1. **Choose or share lists in Apple Reminders:**
   - If eld runs in its own macOS user account, sign Reminders into iCloud on that account and share one or more lists
     via iCloud with your personal Apple ID.
   - If eld runs in your own macOS account, create or pick one or more dedicated lists for eld to access.
2. **Put `eld-apple-reminders` on `PATH`** (for example `~/.local/bin/eld-apple-reminders`):
   ```sh
   #!/bin/sh
   exec node /path/to/eld/packages/apple-reminders/src/bin.ts "$@"
   ```
   Make it executable (`chmod +x ~/.local/bin/eld-apple-reminders`) and confirm `~/.local/bin` is on `PATH`.
3. **Build and authorize the EventKit helper** from eld's macOS GUI login session (requires Xcode Command Line Tools for
   `swiftc`):
   ```sh
   eld-apple-reminders build
   eld-apple-reminders authorize
   ```
   `build` compiles and ad-hoc signs a minimal `LSUIElement` app bundle at `~/.local/libexec/EldAppleReminders.app` (or
   `config.helper` if set). Launching it as an app bundle gives macOS TCC a stable bundle identity (`dev.eld.apple-reminders`)
   so permission survives Homebrew Node upgrades and works under `launchd`. `authorize` triggers the macOS Reminders
   prompt when run in an active console login session; if you are setting up over Screen Sharing while another user
   holds the console, add `~/.local/libexec/EldAppleReminders.app` directly in **System Settings → Privacy & Security →
   Reminders**. Note that rebuilding the ad-hoc bundle updates its signature, so re-grant access if `verify` reports
   permission denied after a rebuild.
4. **Check exact list names:**
   ```sh
   eld-apple-reminders lists
   ```
   Share the exact list name(s) you want allowlisted, and which one should be first (the default target when a write
   tool omits `list`).

## 2. Configure `eld.json` (eld)

Load `src/extension.ts` and the `apple-reminders` skill in the sessions that should use Reminders, and add the sensor
under `packages`:

```json
{
  "sessions": {
    "main": {
      "extensions": ["/path/to/eld/packages/apple-reminders/src/extension.ts"],
      "skills": ["/path/to/eld/packages/apple-reminders/skills/apple-reminders"]
    },
    "proactive": {
      "extensions": ["/path/to/eld/packages/apple-reminders/src/extension.ts"],
      "skills": ["/path/to/eld/packages/apple-reminders/skills/apple-reminders"]
    }
  },
  "packages": {
    "apple-reminders": {
      "module": "/path/to/eld/packages/apple-reminders/src/eld.ts",
      "config": {
        "lists": ["Shared"],
        "pollEvery": 2,
        "helper": "/Users/eld/.local/libexec/EldAppleReminders.app"
      }
    }
  }
}
```

- `lists`: non-empty array of exact Apple Reminders list names to allowlist. All reads and writes are restricted to
  these lists; the first entry is the default for write tools when `list` is omitted.
- `pollEvery`: polling interval in minutes (default: `2`).
- `debounce`: quiet period in minutes before emitting `apple-reminders/added` or `apple-reminders/updated` (default:
  `3`). Continued edits push the timer forward; completing or deleting the item cancels any pending debounced signal.
- `helper`: optional path to the compiled helper app bundle (defaults to `~/.local/libexec/EldAppleReminders.app`). Omit
  it unless you want the bundle stored elsewhere.
- Restricted sessions that specify an explicit `tools` allowlist must include whichever `reminders_*` tools they should
  be able to call.
- On its first poll of a list, the sensor snapshots existing items and emits nothing, so pre-existing reminders do not
  wake anyone.

## 3. Wake a job on Reminders signals (eld, optional)

The sensor emits three signals (each has a guide in `packages/apple-reminders/signals/`):

| Signal                      | When                                                                      |
| --------------------------- | ------------------------------------------------------------------------- |
| `apple-reminders/completed` | A reminder on an allowlisted list is marked completed (immediate)         |
| `apple-reminders/added`     | A new open reminder appears on an allowlisted list (debounced)            |
| `apple-reminders/updated`   | An open reminder on an allowlisted list is edited or reopened (debounced) |

Example job at `~/.eld/jobs/proactive.md` (combine with `eld/held` and any other signals from enabled packages):

```markdown
---
on: [apple-reminders/completed, apple-reminders/added, apple-reminders/updated, eld/held]
session: proactive
fresh: true
---

Something arrived or changed. Read what woke you, follow it into the session's notes, open tasks, and calendar for
context, and decide following the eld skill's proactive reference whether to text the person now. Record a decision for
each subject with `decide`.
```

## 4. Verify

1. **The person** runs `eld-apple-reminders verify` from eld's macOS login session — it verifies `eld.json`, the helper
   app bundle, macOS Reminders access, and every allowlisted list, printing open counts as JSON.
2. **eld** runs `eld check`.
3. **eld** runs `eld restart` (or has the person run `eld install` if the daemon isn't installed yet).
