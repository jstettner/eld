# Onboarding

When `eld.json` isn't set up yet (or the person asks to set up or expand eld), walk them through it conversationally,
one piece at a time. Don't dump every option at once, and never invent personal details, model IDs, allowlists or
secrets.

## 1. Basics

Ask for:

- Their name (stored as `person.name`).
- Their IANA time zone (stored as `zone`, such as `America/New_York` or `America/Los_Angeles`).
- Which model they want for `main` (the interactive terminal), and whether they want a separate model for background
  work (`proactive`) or chats (`imessage`). Check what models pi has configured in this account rather than guessing.

Create or update `eld.json` (see [configuration](configuration.md)) and run `eld check`.

## 2. Discover shipped packages

Shipped packages installed alongside eld sit in the sibling `packages/` folder (the path named in your `eld` prompt
section). Don't assume what's installed — list that directory and inspect each package's skill
(`packages/<name>/skills/<name>/SKILL.md`) to see what's available.

Briefly describe what each package does in plain language and ask which ones they'd like to turn on first.

## 3. Set up one package at a time

Before editing `eld.json` for a package:

1. Read its `SKILL.md` (and any `references/setup.md` it links to) with the `read` tool.
2. Separate what **the person** must do from what **you** do:
   - **The person**: installing apps, granting macOS permissions, creating OAuth tokens, running `eld secret set <name>`,
     and running `eld install` from their macOS login session. Give exact steps and wait for them to confirm.
   - **You**: editing `eld.json`, creating starter `jobs/*.md` files, initializing folders/git repos when a package
     asks for one, running `eld check`, and running `eld restart` once the service is installed.
3. Verify each package works before moving on (each package's setup skill gives its verify command).

## 4. Set up the proactive loop (optional)

Once the person has a channel (such as iMessage) and at least one context or sensor package (such as notes, tasks, mail
or calendar), offer to wire up the proactive loop described in [proactive](proactive.md):

1. A **signal triage job** (`jobs/proactive.md`, `fresh: true`) waking on the signals from the packages they enabled
   plus `eld/held`, using a `proactive` session with their context skills and send tool.
2. A **morning and evening brief** (`jobs/brief.md`, `fresh: true`) covering today's schedule and prep in the morning
   and tomorrow's full lookahead (including all-day events, open tasks and cross-note prep) in the evening.
3. Ask explicitly whether they want any **opt-in standing rules** in a local skill — for instance, letting eld
   proactively hold focus blocks on their calendar when a task with a deadline matches a free slot (confirming which
   calendar or invitee, working hours, block length and daily cap). Leave autonomous calendar edits off unless they opt
   in.

Run `eld check` after adding jobs or local skills.

## 5. Service and backups

Once the person has at least one job, listener or sensor configured:

- Have them run `eld install` from their macOS login session to start the background service (or run `eld restart` if
  `eld status` shows it's already running).
- Offer to set up encrypted/private git backups once things are working (see [backup](backup.md)).
