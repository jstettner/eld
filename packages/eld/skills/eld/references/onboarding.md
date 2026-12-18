# Onboarding

When `eld.json` isn't set up yet (or the person asks to set up or expand eld), walk them through it conversationally,
one piece at a time. Don't dump every option at once, and never invent personal details, model IDs, allowlists or
secrets.

## 1. Basics

Ask for:

- Their name (stored as `person.name`).
- Their IANA time zone (stored as `person.zone`, such as `America/New_York` or `America/Los_Angeles`).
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

Some packages ship separate composable pi extensions so each session only gets the capabilities it needs. For example,
`@eld/google` ships `packages/google/src/calendar.ts` and `packages/google/src/mail.ts` independently — load both in
full private sessions, or only `calendar.ts` in restricted sessions such as shared group chats. MCP servers configured
in `~/.pi/agent/mcp.json` opt in per-session with `"mcp": true` (see [configuration](configuration.md)).

## 4. Set up the proactive loop (optional)

Once the person has a channel (such as iMessage) and at least one context or sensor package (such as notes, tasks, mail
or calendar), offer to wire up the proactive loop described in [proactive](proactive.md):

1. A **signal triage job** (`jobs/proactive.md`, `fresh: true`) waking on the signals from the packages they enabled
   (for example mail, calendar, or `@eld/apple-reminders` signals `apple-reminders/completed`, `apple-reminders/added`,
   and `apple-reminders/updated`) plus `eld/held`, using a `proactive` session with their context skills and send tool.
2. A **morning and evening brief** (`jobs/brief.md`, `fresh: true`) covering today's schedule and prep in the morning
   and tomorrow's full lookahead (including all-day events, open tasks and cross-note prep) in the evening.
3. Ask explicitly whether they want any **opt-in standing rules** in a local skill — for instance, letting eld
   proactively hold focus blocks on their calendar when a task with a deadline matches a free slot (confirming which
   calendar or invitee, working hours, block length and daily cap), or — if `@eld/apple-reminders` is enabled —
   confirming which shared lists to allowlist and whether they want confirmed-scope daily materialization and rollover
   cleanup captured in a local skill (such as `skills/reminders/SKILL.md`). Leave autonomous calendar edits and
   reminders writes off unless they opt in.

Run `eld check` after adding jobs or local skills.

## 5. Shared group chats & workspaces (optional)

If the person wants eld in a shared group chat (for example, with a partner or family), set up a dedicated restricted
group session rather than reusing their private 1:1 session:

1. **Create a narrow group session** (such as `imessage-group`) in `eld.json`:
   - Omit `bash` by setting `tools` to the file tools (`read`, `edit`, `write`, `grep`, `find`, `ls`) plus any
     extension tools loaded in that session (`tools` is a strict allowlist over both built-in and extension tools).
   - Load `packages/ontology/skills/ontology` so the group can keep notes and tasks in its own vault (`ontology/` inside
     its workspace).
   - Load `packages/memory/src/group.ts` instead of `extension.ts` so the session reads the owner's global `USER.md` and
     `MEMORY.md` read-only and writes only to the group's own `MEMORY.md`.
   - If the group should access calendars without `bash` or Gmail, load `packages/google/src/calendar.ts` alongside
     `packages/google/skills/google` (leaving out `src/mail.ts`).
2. **Wire it on the BlueBubbles listener** with `groupSession`, `owner`, `trusted` (co-participants allowed in the
   group), and `people` (handle-to-name map for thread names and speaker labels).
3. **How it stays isolated**:
   - Group chats are mention-only (`eld`, direct replies to eld's messages, or owner-only slash commands); messages
     between mentions are recorded passively for context.
   - eld automatically gives each isolated thread its own workspace at `~/.eld/workspaces/<thread>/` (don't add a
     `cwd` key to the session), which `@eld/backup` includes automatically with eld's home.
   - The workspace guard blocks shell tools and any file access outside that workspace (aside from reading loaded
     skills).

Example `eld.json` snippet (replace `/path/to/eld`, phone numbers, and names with the person's values):

```json
{
  "sessions": {
    "imessage": {
      "compactAfterIdle": 120,
      "extensions": [
        "/path/to/eld/packages/bluebubbles/src/extension.ts",
        "/path/to/eld/packages/memory/src/extension.ts",
        "/path/to/eld/packages/google/src/calendar.ts",
        "/path/to/eld/packages/google/src/mail.ts",
        "/path/to/eld/packages/apple-reminders/src/extension.ts"
      ],
      "skills": [
        "/path/to/eld/packages/ontology/skills/ontology",
        "/path/to/eld/packages/google/skills/google",
        "/path/to/eld/packages/apple-reminders/skills/apple-reminders"
      ]
    },
    "imessage-group": {
      "isolated": true,
      "compactAfterIdle": 120,
      "tools": [
        "read",
        "edit",
        "write",
        "grep",
        "find",
        "ls",
        "memory",
        "calendar_list",
        "calendar_get",
        "calendar_create",
        "calendar_update",
        "calendar_delete",
        "calendar_rsvp"
      ],
      "extensions": [
        "/path/to/eld/packages/memory/src/group.ts",
        "/path/to/eld/packages/google/src/calendar.ts"
      ],
      "skills": [
        "/path/to/eld/packages/ontology/skills/ontology",
        "/path/to/eld/packages/google/skills/google"
      ]
    }
  },
  "packages": {
    "apple-reminders": {
      "module": "/path/to/eld/packages/apple-reminders/src/eld.ts",
      "config": {
        "lists": ["Today"]
      }
    },
    "bluebubbles": {
      "module": "/path/to/eld/packages/bluebubbles/src/eld.ts",
      "config": {
        "session": "imessage",
        "groupSession": "imessage-group",
        "password": { "secret": "bluebubbles-password" },
        "allow": ["+15551234567"],
        "owner": "+15551234567",
        "trusted": ["+15557654321"],
        "people": {
          "+15551234567": "Rosa",
          "+15557654321": "Sam"
        }
      }
    }
  }
}
```

Run `eld check` and `eld restart` after adding `groupSession`.

## 6. Service and backups

Once the person has at least one job, listener or sensor configured:

- Have them run `eld install` from their macOS login session to start the background service (or run `eld restart` if
  `eld status` shows it's already running).
- Offer to set up encrypted/private git backups using `@eld/backup` (`packages/backup/skills/backup/SKILL.md`) once things are working.
