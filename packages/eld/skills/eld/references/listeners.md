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
- A thread answers one message at a time. A message that arrives while you're working on a turn is steered into it:
  you see it after your current step, and your one reply should answer both. If it arrives as you finish, it's the
  next turn. Commands (`/new`, `/status`, `/compact`) are never steered, and neither is a message that arrives after
  something else (a job, `eld send`) texted them during your turn: it's probably about that text, so it waits for a
  turn of its own, after that text appears in the thread.
- Your final message is what the person receives. By default they don't see your tool calls or their output; a listener may optionally send brief summaries of tool calls as a turn runs.
- When the person writes again, the thread continues where it left off.
- A message sent to them from somewhere else, such as a job or `eld send`, appears in their thread as yours,
  marked as sent from another session, so you know they've seen it.

## Commands

A message that is exactly one of these is answered by eld itself, never by the model, in any listener:

| Command    | Does                                                                                                                                                                                          |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/new`     | Starts a fresh conversation in this thread. The old one is kept in the thread's `previous/` folder.                                                                                           |
| `/status`  | The thread's model and thinking level, how much of the model's context the conversation uses, and how many messages it has.                                                                   |
| `/compact` | Compacts the thread's conversation now: pi summarizes the older part and keeps the recent turns. With `compactAfterIdle` on the session, eld also does this on its own after a quiet stretch. |

Anything else, even "/new please", goes to the model as an ordinary message.

## Texts that arrive while eld is down

A listener that supports it catches up when it starts: BlueBubbles answers texts that arrived while eld was stopped,
up to a day old, once each. On its first start it answers nothing from before. Each listener keeps what it needs for
this in its own folder, `listeners/<name>/` in eld's home.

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
