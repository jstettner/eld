# Listeners

A listener is a channel eld answers on, such as iMessage through BlueBubbles. Each is an eld extension, listed in
`eld.json`:

```json
"packages": {
  "bluebubbles": {
    "module": "/opt/eld/packages/bluebubbles/src/eld.ts",
    "session": "imessage",
    "groupSession": "imessage-group",
    "config": {
      "password": { "secret": "bluebubbles-password" },
      "allow": ["+15551234567"],
      "owner": "+15551234567",
      "trusted": ["+15557654321"]
    }
  }
}
```

| Key            |                                                                                                                                    |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `module`       | The eld extension's module.                                                                                                        |
| `session`      | The session from `eld.json` its 1:1 chats use: model, extensions, skills.                                                          |
| `groupSession` | Optional session from `eld.json` for shared group chats. Leave it out to disable group chats on this listener.                     |
| `config`       | The extension's own settings, checked by the extension. A bad config stops that listener, and the service retries it with backoff. |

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

## Group chats

When a listener sets `groupSession`, group chats run in that session (typically narrower than the 1:1 `session`) under
`sessions/<groupSession>/<thread>/`:

- **Per-group workspace isolation**: eld creates a dedicated workspace at `~/.eld/workspaces/<thread>/` and sets it as
  the session's working directory (included automatically in `eld backup` with eld's home). The built-in workspace guard
  blocks shell tools (`bash`, `powershell`) and any file access outside that workspace, allowing reads outside it only
  for the session's loaded skill folders.
- **No owner internals**: group runs do not load `eld-decisions`, the `eld` skill, or project context files, and the
  environment prompt omits eld's private home paths (`eld.json`, `jobs/`, `sessions/`, `runs/`, `secrets.json`,
  `eld.log`).
- **Passive recording (`hear`)**: between mentions, a listener can record group messages passively into the thread via
  `hear` so the agent sees the surrounding conversation when next woken, without starting a turn or sending a reply.
- **Owner-only slash commands**: `/new`, `/status` and `/compact` in a group chat are accepted only from the owner (for
  BlueBubbles, `config.owner`), never from other participants.

## Commands

A message that is exactly one of these is answered by eld itself, never by the model, in any listener (in group chats,
only when sent by the owner):

| Command    | Does                                                                                                                                                                                          |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/new`     | Starts a fresh conversation in this thread. The old one is kept in the thread's `previous/` folder.                                                                                           |
| `/status`  | The thread's model and thinking level, how much of the model's context the conversation uses, and how many messages it has.                                                                   |
| `/compact` | Compacts the thread's conversation now: pi summarizes the older part and keeps the recent turns. With `compactAfterIdle` on the session, eld also does this on its own after a quiet stretch. |

Anything else, even "/new please", goes to the model as an ordinary message.

## Texts that arrive while eld is down

A listener that supports it catches up when it starts: BlueBubbles answers texts that arrived while eld was stopped,
up to a day old, once each. On its first start it answers nothing from before. Each package keeps what it needs for
this in its own folder, `packages/<name>/` in eld's home.

## Sending without being asked

- `eld send [--to <who>] <text>` sends through eld's channel package, without a model. Without `--to`, it goes to the
  channel's owner (for BlueBubbles, `config.owner`).
- A session with the listener's pi extension can send with its tool. BlueBubbles ships
  `packages/bluebubbles/src/extension.ts`, which adds `send_message`.
- Only people the listener allows can be texted. BlueBubbles only answers direct texts from and sends to its `allow`
  list (and answers group chats whose participants are `owner` and `trusted`).
- Every send goes through eld's daemon, over `eld.sock` in eld's home, so it runs in the account's login session
  wherever it was asked for (`eld` over `ssh` or `sudo -iu`, too). When the daemon isn't running, sending fails and
  says so.

## Channels

Each listener tells you how its channel works in the `eld` section of your prompt, such as BlueBubbles' line that
replies are plain text. Its package's README covers setup and config.
