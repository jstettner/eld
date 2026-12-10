---
name: eld
description: How eld works and how to configure it - eld.json, sessions, MCP servers, scheduled jobs, listeners such as iMessage, extensions, the time zone, and backup. Use when the person asks about eld itself, wants a job, session, MCP server or listener added or changed, or asks why eld did something.
---

# eld

eld is a personal assistant framework: it keeps a person's pi agents running on their own, built from a small core
and the extensions they choose. It runs as a launchd service in the account it's installed in, and:

- runs **jobs**: markdown files with a schedule, or the signals they wake on, and a prompt;
- hosts **listeners**: channels such as iMessage, where each person gets one ongoing conversation (a **thread**);
- opens the **main** session when someone runs `eld` in a terminal.

Each of these is a pi session made only of what `eld.json` lists for it: its extensions, skills, MCP servers, model,
thinking level and tools. Nothing else from the account's pi setup loads.

## What you can't do

eld runs as whoever installed it: in the person's own account, or in one set up just for eld. Some things need the
person, not you: installing apps, granting macOS permissions, admin changes, creating accounts and tokens, and
pasting secrets. Tell them the exact steps instead of trying.

## Where things are

| Path (under eld's home, `~/.eld` unless `ELD_HOME` says otherwise) | What                                                                                                                                   |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `eld.json`                                                         | Sessions, listeners, time zone. See [configuration](references/configuration.md).                                                      |
| `jobs/<name>.md`                                                   | One job each. See [jobs](references/jobs.md).                                                                                          |
| `skills/<name>/`                                                   | Local skills the person added, listed in `eld.json`.                                                                                   |
| `secrets.json`                                                     | Passwords and tokens, which `eld.json` refers to by name. Never read it. See [secrets](references/secrets.md).                         |
| `state.json`                                                       | When each job last ran, and the signals waiting for it. eld's own; don't edit.                                                         |
| `signals/`                                                         | Signals not yet due or delivered. See [signals](references/signals.md). eld's own; don't edit.                                         |
| `decisions.jsonl`                                                  | The last decision about each subject signals name, and when each arrived. See [signals](references/signals.md). eld's own; don't edit. |
| `calibration/`                                                     | The person's notes on what they want done with each kind of signal. See [signals](references/signals.md).                              |
| `sessions/<session>/`                                              | A named session's conversation; a listener's threads are `sessions/<session>/<thread>/`.                                               |
| `runs/<job>/`                                                      | Runs of jobs that have no session of their own.                                                                                        |
| `eld.log`                                                          | What the service did: jobs started and finished, texts received, failures. Never message content.                                      |

## Commands

| Command                                     | Does                                                                                                     |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `eld`                                       | Opens the main session in the terminal.                                                                  |
| `eld jobs`                                  | Lists jobs and when each runs next.                                                                      |
| `eld check`                                 | Checks `eld.json`, every job file, and each session's skills and extensions the way a run loads them.    |
| `eld inspect [session]`                     | Shows what comes from eld's runtime and packages vs. the person's local config (overall or per session). |
| `eld run <job>`                             | Runs a job now, whatever its schedule.                                                                   |
| `eld send [--to <who>] <text>`              | Sends a message through the first listener, with no model involved.                                      |
| `eld start`                                 | Runs the service in the foreground (launchd normally does this; never run it in the background).         |
| `eld status`                                | Shows whether eld's daemon is running, with its PID and start time.                                      |
| `eld restart`                               | Restarts the running daemon through `eld.sock` so launchd respawns it with new code or config.           |
| `eld install` / `eld uninstall`             | Installs or removes the launchd service (run from the account's own macOS login session).                |
| `eld export` / `eld import`                 | Writes a backup of this eld to stdout, or restores one from stdin. See [backup](references/backup.md).   |
| `eld backup run` / `eld backup status`      | Backs up now, or shows the last backup and the next. See [backup](references/backup.md).                 |
| `eld secret set <name>` / `list` / `remove` | Saves secrets outside `eld.json`; the person sets them. See [secrets](references/secrets.md).            |

Restart the service, so it rereads which sessions listeners use: `eld restart`. Never fall back to running `eld start`
in the background; if the service isn't running, the person installs it with `eld install` from the account's macOS
login session.

## Where things go

Keep each thing in one place, small: merge or replace rather than append, and say what you changed when you shorten
or remove something the person or another run wrote.

| What                                                                                | Where                                                                                                      |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| How eld works                                                                       | Nowhere: it's in this skill. If it's wrong or missing, tell the person; that's a bug in eld, not a memory. |
| eld's configuration: sessions, jobs, schedules, models                              | `eld.json` and `jobs/`, only when the person asks, checked with `eld check`.                               |
| Standing rules or procedures for some tasks (how to triage mail, how to send email) | A skill in eld's home, `skills/<name>/SKILL.md`, listed in `eld.json` for the sessions that need it.       |
| What the person wants to be interrupted about                                       | Calibration notes (see [proactive](references/proactive.md)).                                              |
| The person's name, or what they want to be called                                   | `person.name` in `eld.json`, checked with `eld check`.                                                     |
| Who the person is, and preferences true for every task                              | The memory extension's profile, if the session has one.                                                    |
| Facts about their world: people, companies, plans, tasks                            | Their notes, such as an ontology vault, if the session has one.                                            |
| Your voice and identity                                                             | Their soul, `~/.pi/agent/APPEND_SYSTEM.md`, only when they ask.                                            |

## Runtime vs. local config

Behavior comes from one of two layers. Keep them distinct, and name which layer and file you mean whenever the person
asks why eld did something or asks to change how it behaves (run `eld inspect` or `eld inspect <session>` to check):

- **The runtime (shipped, read-only):** eld's own prompt sections, tools (`decide`, `held`), this skill and its
  references (such as [proactive](references/proactive.md)), and any installed packages listed in `eld.json` from
  outside eld's home (their code, extensions, listeners, sensors, skills and signal guides). Never edit runtime files,
  even if they're writable, and don't hide a runtime bug or wrong shipped default behind a memory note or job-prompt
  workaround—name the package and file as a change for the eld repo instead.
- **Local config (this person's setup):** `eld.json`, `jobs/`, local `skills/` and extensions inside eld's home,
  `calibration/`, memory, and the soul (`~/.pi/agent/APPEND_SYSTEM.md`). State files (`state.json`, `signals/`,
  `decisions.jsonl`, `listeners/`) belong to the runtime; don't edit them.

## Changing eld

Before changing anything, say where the current behavior comes from (runtime default or local file, with its path) and
which layer the change belongs in: a local config edit or override (such as `calibration/` over `proactive.md`, a local
skill, a job, or `eld.json`), or an upstream change in the eld repo.

When the person asks for a local change (a job, a session, a model, a schedule), edit `eld.json` or `jobs/` yourself,
then run `eld check` and fix what it reports before you tell them it's done. A bad `eld.json` stops every job until
it's fixed. Say which files you changed and whether it needs a restart (see [configuration](references/configuration.md)).
Change local config only when the person asks.

## References

- [onboarding](references/onboarding.md): setting up a new eld by chatting, discovering packages, and first-run order.
- [configuration](references/configuration.md): `eld.json`, sessions, MCP servers, the time zone, what takes effect when.
- [jobs](references/jobs.md): job files, schedules, where runs go, debugging a job.
- [signals](references/signals.md): jobs that wake when something happens, timers, and calibration notes.
- [proactive](references/proactive.md): deciding whether something deserves the person's attention, and learning from
  their feedback about it.
- [listeners](references/listeners.md): threads, how chats are answered, sending, channels.
- [extensions](references/extensions.md): pi extensions and skills, eld extensions, bringing your own.
- [environment](references/environment.md): what eld tells you every turn, and why.
- [backup](references/backup.md): backing up to git, what's in a backup and what isn't, restoring.
- [secrets](references/secrets.md): where passwords and tokens go, and why you never read them.
