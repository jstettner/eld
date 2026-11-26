---
name: eld
description: How eld works and how to configure it - eld.json, sessions, scheduled jobs, listeners such as iMessage, extensions, the time zone, and what only the operator can do. Use when the person asks about eld itself, wants a job, session or listener added or changed, or asks why eld did something.
---

# eld

eld is a personal assistant framework: it keeps a person's pi agents running on their own, built from a small core
and the extensions they choose. It runs in an account of its own (the **agent account**), started by a launchd
service, and:

- runs **jobs**: markdown files with a schedule and a prompt;
- hosts **listeners**: channels such as iMessage, where each person gets one ongoing conversation (a **thread**);
- opens the **main** session when someone runs `eld` in a terminal.

Each of these is a pi session made only of what `eld.json` lists for it: its extensions, skills, model, thinking
level and tools. Nothing else from the account's pi setup loads.

## Two accounts

- **The agent account** (where you run) owns `~/.eld` and everything eld does. You can read and change its files.
- **The operator** is the person's own account. It installs and updates eld's code, grants macOS permissions, and
  holds anything the agent mustn't touch, such as backups and their credentials (`eld backup`). You can't act as the operator: when something
  needs it, tell the person the exact command to run there.

## Where things are

| Path (under eld's home, `~/.eld` unless `ELD_HOME` says otherwise) | What                                                                                              |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `eld.json`                                                         | Sessions, listeners, time zone. See [configuration](references/configuration.md).                 |
| `jobs/<name>.md`                                                   | One job each. See [jobs](references/jobs.md).                                                     |
| `state.json`                                                       | When each job last ran. eld's own; don't edit.                                                    |
| `sessions/<session>/`                                              | A named session's conversation; a listener's threads are `sessions/<session>/<thread>/`.          |
| `runs/<job>/`                                                      | Runs of jobs that have no session of their own.                                                   |
| `eld.log`                                                          | What the service did: jobs started and finished, texts received, failures. Never message content. |

## Commands

| Command                         | Does                                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `eld`                           | Opens the main session in the terminal.                                                                |
| `eld jobs`                      | Lists jobs and when each runs next.                                                                    |
| `eld run <job>`                 | Runs a job now, whatever its schedule.                                                                 |
| `eld send [--to <who>] <text>`  | Sends a message through the first listener, with no model involved.                                    |
| `eld start`                     | Runs the service in the foreground (launchd normally does this).                                       |
| `eld install` / `eld uninstall` | Installs or removes the launchd service in this account.                                               |
| `eld export` / `eld import`     | Writes a backup of this eld to stdout, or restores one from stdin. See [backup](references/backup.md). |

Restart the service, so it rereads which sessions listeners use: `launchctl kickstart -k gui/$(id -u)/eld`.

## Changing eld

Change `eld.json` or `jobs/` only when the person asks, and say what you changed. Check the result: `eld jobs`
reports a job file it can't read, and a bad `eld.json` stops jobs from running until it's fixed.

## References

- [configuration](references/configuration.md): `eld.json`, sessions, the time zone, what takes effect when.
- [jobs](references/jobs.md): job files, schedules, where runs go, debugging a job.
- [listeners](references/listeners.md): threads, how chats are answered, sending, channels.
- [extensions](references/extensions.md): pi extensions and skills, eld extensions, bringing your own.
- [environment](references/environment.md): what eld tells you every turn, and why.
- [backup](references/backup.md): what's backed up and what isn't, scheduled backups the operator sets up, restoring.
