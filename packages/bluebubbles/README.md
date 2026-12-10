# @eld/bluebubbles

iMessage for eld, through [BlueBubbles Server](https://bluebubbles.app). eld answers direct texts from people on an allowlist (one thread per person), joins trusted group chats when mentioned, and lets agents text people with the `send_message` tool.

## Setup

In eld's macOS account, which must stay the logged-in console user:

1. Sign Messages in to the Apple ID eld texts from.
2. Install BlueBubbles Server, local network only, and give it a password.
3. Allow its Full Disk Access, Accessibility and Automation (Messages) prompts.
4. In its API settings, allow webhooks to reach local network addresses.

Then add BlueBubbles under `packages` in `eld.json`:

```json
"packages": {
  "bluebubbles": {
    "module": "/path/to/eld/packages/bluebubbles/src/eld.ts",
    "config": {
      "session": "imessage",
      "groupSession": "imessage-group",
      "password": { "secret": "bluebubbles-password" },
      "allow": ["+15551234567", "ben@example.com"],
      "owner": "+15551234567",
      "trusted": ["+15557654321"],
      "people": {
        "+15551234567": "Alex",
        "+15557654321": "Sam"
      }
    }
  }
}
```

| Key            |                                                                                       |
| -------------- | ------------------------------------------------------------------------------------- |
| `session`      | Session from `eld.json` used for 1:1 chats and outbound `send` notes                  |
| `groupSession` | Optional session from `eld.json` for trusted group chats (mark it `"isolated": true`) |
| `password`     | BlueBubbles Server's password, as a secret: `eld secret set bluebubbles-password`     |
| `allow`        | Who eld answers in direct chats and may text: phone numbers (`+1…`) or emails         |
| `owner`        | The owner's handle (default for `send_message` and `eld send`); must be on `allow`    |
| `trusted`      | Handles trusted in group chats alongside `owner`, default `[]`                        |
| `people`       | Map of handle to display name used for group threads and speaker labels, default `{}` |
| `server`       | BlueBubbles Server's address, default `http://127.0.0.1:1234`                         |
| `port`         | Where eld listens for BlueBubbles' webhook, on `127.0.0.1`, default `8645`            |
| `shortcut`     | Send through this shortcut instead of BlueBubbles (below)                             |
| `trace`        | Send `>` bubbles summarizing tool calls in direct chats, default `false`              |

## Group chats

Set `groupSession` in `config` (pointing to an `"isolated": true` session in `eld.json`) and list handles in `trusted` to let eld participate in group chats. On every incoming group message, eld fetches the chat's current participants from BlueBubbles and only accepts the chat when `owner` is in it and every other participant is in `trusted`.

Group chats are mention-only: eld records other messages passively for context and only replies when someone mentions `eld`, replies directly to one of eld's messages, or when `owner` runs a slash command (`/new`, `/compact`, `/status`). Tool traces are always disabled in group chats.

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

Texts still arrive through BlueBubbles, and Shortcuts handles both direct and group replies.
