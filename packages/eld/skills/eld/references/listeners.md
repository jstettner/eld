# Listeners

A listener is a channel eld answers on, such as iMessage through BlueBubbles. Each is an eld extension, listed in
`eld.json`:

```json
"listeners": [
  { "module": "/opt/eld/packages/bluebubbles/src/eld.ts", "session": "imessage", "config": { } }
]
```

| Key       |                                                                                                                                    |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `module`  | The eld extension's module.                                                                                                        |
| `session` | The session from `eld.json` its chats use: model, extensions, skills.                                                              |
| `config`  | The extension's own settings, checked by the extension. A bad config stops that listener, and the service retries it with backoff. |

## Threads

- Each person gets one **thread**: one ongoing conversation, in `sessions/<session>/<thread>/`.
- A thread answers one message at a time. What arrives during a turn is handled after it.
- Your final message is what the person receives. They don't see your tool calls or their output.
- When the person writes again, the thread continues where it left off.
- A message sent to them from somewhere else, such as a job or `eld send`, appears in their thread as yours,
  marked as sent from another session, so you know they've seen it.

## Sending without being asked

- `eld send [--to <who>] <text>` sends through the first listener, without a model. Without `--to`, it goes to the
  listener's home (for BlueBubbles, `config.home`).
- A session with the listener's pi extension can send with its tool. BlueBubbles ships
  `packages/bluebubbles/src/extension.ts`, which adds `send_message`.
- Only people the listener allows can be texted. BlueBubbles only answers and texts its `allow` list.
- Every send goes through eld's daemon, over `eld.sock` in eld's home, so it runs in the account's login session
  wherever it was asked for (`eld` over `ssh` or `sudo -iu`, too). When the daemon isn't running, sending fails and
  says so.

## Channels

Each listener tells you how its channel works in the `eld` section of your prompt, such as BlueBubbles' line that
replies are plain text. Its package's README covers setup and config.
