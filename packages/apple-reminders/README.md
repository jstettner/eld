# @eld/apple-reminders

Apple Reminders for eld on macOS, via EventKit and scoped strictly to allowlisted lists:

- **Pi extension (`src/extension.ts`)**: registers `reminders_list`, `reminders_add`, `reminders_update`,
  `reminders_complete`, and `reminders_remove`.
- **`eld-apple-reminders` CLI**: builds and signs the Swift EventKit helper, requests macOS Reminders permission, lists
  available lists, reads configured lists, and verifies setup. Every command prints JSON.
- **A sensor (`src/eld.ts`)**: polls allowlisted lists and emits `apple-reminders/completed`, debounced
  `apple-reminders/added`, and debounced `apple-reminders/updated`, suppressing eld's own writes.
- **The `apple-reminders` skill**, and a guide for each signal in `signals/`.

## Building, authorizing, and sharing lists

If eld runs in its own macOS user account, sign Reminders into iCloud on that account and share one or more lists with
your personal Apple ID. If eld runs in your own account, pick or create dedicated lists to allowlist.

Put `eld-apple-reminders` on the `PATH` of eld's account (`~/.local/bin/eld-apple-reminders`):

```sh
#!/bin/sh
exec node /opt/eld/packages/apple-reminders/src/bin.ts "$@"
```

From eld's macOS GUI login session (requires Xcode Command Line Tools for `swiftc`):

```sh
eld-apple-reminders build
eld-apple-reminders authorize
eld-apple-reminders lists
```

`build` compiles and ad-hoc signs the helper app bundle at `~/.local/libexec/EldAppleReminders.app` (or `config.helper`).
`authorize` prompts macOS for Reminders access (or add `EldAppleReminders.app` in **System Settings → Privacy & Security →
Reminders** if setting up over Screen Sharing). Once `eld.json` is configured, verify everything with:

```sh
eld-apple-reminders verify
```

## Setup

### Pi extension

Load `src/extension.ts` and the `apple-reminders` skill into the sessions that should reach Reminders in `eld.json`:

```json
"sessions": {
  "main": {
    "extensions": ["/opt/eld/packages/apple-reminders/src/extension.ts"],
    "skills": ["/opt/eld/packages/apple-reminders/skills/apple-reminders"]
  }
}
```

- **`src/extension.ts`** registers `reminders_list`, `reminders_add`, `reminders_update`, `reminders_complete`, and
  `reminders_remove`. Every call is restricted to `packages.apple-reminders.config.lists`; omitting `list` reads all
  allowlisted lists on `reminders_list` and targets the first configured list on write tools.

### CLI (`eld-apple-reminders`)

| Command                                            | What it does                                                                                 |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `eld-apple-reminders build`                        | Compiles and signs the EventKit helper app bundle (`~/.local/libexec/EldAppleReminders.app`) |
| `eld-apple-reminders authorize`                    | Requests macOS Reminders access from eld's GUI login session                                 |
| `eld-apple-reminders lists`                        | Lists available Reminders list names in this macOS account                                   |
| `eld-apple-reminders list [--list <name>] [--all]` | Reads reminders on configured lists (`--all` includes completed items)                       |
| `eld-apple-reminders verify`                       | Verifies config, helper app bundle, macOS permission, and every configured list              |

### Sensor

Add the sensor under `packages` in `eld.json`:

```json
"packages": {
  "apple-reminders": {
    "module": "/opt/eld/packages/apple-reminders/src/eld.ts",
    "config": { "lists": ["Shared"], "pollEvery": 2 }
  }
}
```

It polls every 2 minutes by default and debounces `added` and `updated` signals by 3 minutes (`debounce`, optional
`helper` overrides the compiled app bundle path). On its first poll of a list it snapshots where things stand and emits
nothing, so pre-existing reminders don't wake anyone. Writes made through eld's tools are suppressed automatically, and
pending debounced signals are cancelled if an item is completed or deleted before they fire. A job wakes on what it
emits:

```markdown
---
on: [apple-reminders/completed, apple-reminders/added, apple-reminders/updated]
session: proactive
---
```

| Signal                      | When                                                                   | `data`       |
| --------------------------- | ---------------------------------------------------------------------- | ------------ |
| `apple-reminders/completed` | A reminder on an allowlisted list is marked complete (immediate)       | `id`, `list` |
| `apple-reminders/added`     | A new open reminder appears on an allowlisted list (debounced)         | `id`, `list` |
| `apple-reminders/updated`   | An open reminder on an allowlisted list is edited/reopened (debounced) | `id`, `list` |

Each signal uses subject `apple-reminders:<id>`.
