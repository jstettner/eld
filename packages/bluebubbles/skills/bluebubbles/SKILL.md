---
name: bluebubbles
description: Set up and configure iMessage for eld through BlueBubbles Server, including allowlists, sending via Shortcuts, the send_message tool, and live tool-call traces. Use when the person wants to connect iMessage, change BlueBubbles settings in eld.json, or turn tool traces on or off.
---

# BlueBubbles

`@eld/bluebubbles` connects eld to iMessage through [BlueBubbles Server](https://bluebubbles.app). The listener answers
texts from people on an allowlist (one thread per person), and sessions that load its pi extension can text them with
`send_message`.

## Onboarding

Parts that touch macOS apps, permissions or secrets belong to the person — give them the exact steps rather than trying
them yourself:

1. In eld's macOS account (which must stay the logged-in console user), sign Messages in to the Apple ID eld texts from.
2. Install BlueBubbles Server (local network only) and set a server password.
3. Grant BlueBubbles Full Disk Access, Accessibility and Automation (Messages), and enable local-network webhooks in its
   API settings.
4. Save the password as an eld secret:
   ```bash
   eld secret set bluebubbles-password
   ```

Then add the listener and session to `eld.json` (adding `compactAfterIdle` keeps long chat threads tidy), run
`eld check`, and run `eld restart` (or have the person run `eld install` the first time):

```json
{
  "sessions": {
    "imessage": {
      "compactAfterIdle": 120,
      "extensions": ["/path/to/eld/packages/bluebubbles/src/extension.ts"]
    }
  },
  "listeners": [
    {
      "module": "/path/to/eld/packages/bluebubbles/src/eld.ts",
      "session": "imessage",
      "config": {
        "password": { "secret": "bluebubbles-password" },
        "allow": ["+15551234567"],
        "home": "+15551234567"
      }
    }
  ]
}
```

Add `/path/to/eld/packages/bluebubbles/src/extension.ts` to any other session (like `proactive`) that should be able to
text people with `send_message`.

To verify sending once the daemon is running, run `eld send "hi from eld"` — it texts `home` directly.

## Config keys

| Key        |                                                                                     |
| ---------- | ----------------------------------------------------------------------------------- |
| `password` | BlueBubbles Server's password, referenced as `{ "secret": "bluebubbles-password" }` |
| `allow`    | Phone numbers (`+1…`) or emails eld answers and may text                            |
| `home`     | Default recipient for `send_message` and `eld send`; must be on `allow`             |
| `server`   | BlueBubbles Server URL, default `http://127.0.0.1:1234`                             |
| `port`     | Local port for BlueBubbles webhooks on `127.0.0.1`, default `8645`                  |
| `shortcut` | Send through a macOS Shortcut instead of BlueBubbles AppleScript                    |
| `trace`    | Send `>` bubbles summarizing tool calls while a turn runs, default `false`          |

## Showing tool activity (`trace`)

Set `"trace": true` on the listener's `config` to show what the agent reads, writes, searches and runs as it works on a
text:

```json
{
  "module": "/path/to/eld/packages/bluebubbles/src/eld.ts",
  "session": "imessage",
  "config": {
    "password": { "secret": "bluebubbles-password" },
    "allow": ["+15551234567"],
    "home": "+15551234567",
    "trace": true
  }
}
```

After saving `eld.json`, run `eld check` and `eld restart`.

How it behaves:

- Tool calls are debounced so parallel calls collapse into one bubble and long turns send at most one update every ~9
  seconds, without needing BlueBubbles' Private API or disabling SIP.
- Any remaining tool calls arrive as a separate `>` bubble right before the reply bubble, for example:
  ```text
  > read ontology/tasks/groceries.md
  > edit ontology/tasks/groceries.md
  > web search "Fellow Ode Gen 2"
  ```
- Paths are shown relative to eld's working directory; internal `SKILL.md` / skill-folder reads and blocked or failed
  calls before a flush are omitted; shell commands are shown without a `bash` prefix, truncated to one short line.
- Trace bubbles are never added to the conversation history, and a person can still text mid-turn to steer the agent if
  they see it looking in the wrong place.
- Turn it off again by setting `"trace": false` (or removing `trace`), running `eld check`, and running `eld restart`.

## Sending through Shortcuts

If macOS Automation permissions fail to stick and BlueBubbles logs `Not authorized to send Apple events to Messages`:

1. Have the person open `packages/bluebubbles/shortcuts/eld send.shortcut` in eld's account and add it.
2. Add `"shortcut": "eld send"` to the listener's `config`, run `eld check`, and run `eld restart`.

Incoming texts still arrive through BlueBubbles, and `trace` bubbles send through the shortcut too.
