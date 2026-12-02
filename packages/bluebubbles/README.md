# @eld/bluebubbles

iMessage for eld, through [BlueBubbles Server](https://bluebubbles.app). eld answers texts from people on an allowlist, one thread per person, and agents can text them with the `send_message` tool.

## Setup

In eld's macOS account, which must stay the logged-in console user:

1. Sign Messages in to the Apple ID eld texts from.
2. Install BlueBubbles Server, local network only, and give it a password.
3. Allow its Full Disk Access, Accessibility and Automation (Messages) prompts.
4. In its API settings, allow webhooks to reach local network addresses.

Then add a listener to `eld.json`:

```json
"listeners": [{
  "module": "/path/to/eld/packages/bluebubbles/src/eld.ts",
  "session": "imessage",
  "config": {
    "password": { "secret": "bluebubbles-password" },
    "allow": ["+15551234567", "ben@example.com"],
    "home": "+15551234567"
  }
}]
```

| Key        |                                                                                   |
| ---------- | --------------------------------------------------------------------------------- |
| `password` | BlueBubbles Server's password, as a secret: `eld secret set bluebubbles-password` |
| `allow`    | Who eld answers and may text: phone numbers (`+1…`) or emails                     |
| `home`     | Who `send_message` texts when no one is named; must be on `allow`                 |
| `server`   | BlueBubbles Server's address, default `http://127.0.0.1:1234`                     |
| `port`     | Where eld listens for BlueBubbles' webhook, on `127.0.0.1`, default `8645`        |
| `shortcut` | Send through this shortcut instead of BlueBubbles (below)                         |
| `trace`    | Send `>` bubbles summarizing tool calls while a turn runs, default `false`        |

To let a session's agent text people, add `/path/to/eld/packages/bluebubbles/src/extension.ts` to its `extensions`. To
teach a session how to set up and configure BlueBubbles, add `/path/to/eld/packages/bluebubbles/skills/bluebubbles` to
its `skills`.

## Showing tool activity

Set `"trace": true` in the listener's `config` (and restart eld) to send debounced `>` bubbles showing what the agent
reads, edits, writes, searches and runs while answering a text, with any remaining activity sent as a separate `>`
bubble right before the reply:

```text
> read ontology/tasks/groceries.md
> edit ontology/tasks/groceries.md
> web search "Fellow Ode Gen 2"
```

Works with both BlueBubbles AppleScript and Shortcuts, with no Private API or SIP changes required.

## Sending through Shortcuts

On macOS 27, Automation permission can fail to stick, and BlueBubbles' sends fail with `Not authorized to send Apple events to Messages`. Then send through Shortcuts instead:

1. Open `shortcuts/eld send.shortcut` in eld's account and add it.
2. Set `"shortcut": "eld send"` in the listener's config and restart eld.

Texts still arrive through BlueBubbles.
