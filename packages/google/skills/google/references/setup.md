# Setting up Google

`@eld/google` connects eld to one Google account for Gmail and Calendar through four parts: two composable pi
extensions (`src/calendar.ts` and `src/mail.ts`), the `eld-google` CLI, the `google` skill, and a sensor that emits
signals when mail arrives or calendar events change.

## 1. OAuth credentials and secrets (the person)

Creating the Google Cloud OAuth client, authorizing the account and saving secrets belong to the person — give them
these steps rather than trying them yourself:

1. In Google Cloud Console, enable the **Gmail API** and **Google Calendar API** and create a **Desktop app** OAuth
   client.
2. Authorize the Google account eld will sign in as (with offline access so you get a refresh token) using these scopes:
   - `https://www.googleapis.com/auth/gmail.modify`
   - `https://www.googleapis.com/auth/gmail.send`
   - `https://www.googleapis.com/auth/calendar`
3. Save the three values as eld secrets:
   ```bash
   eld secret set google-client-id
   eld secret set google-client-secret
   eld secret set google-refresh-token
   ```

If eld should also read calendars from the person's main Google account, have them share those calendars with eld's
Google account.

## 2. Put `eld-google` on `PATH`

Create an executable wrapper at `~/.local/bin/eld-google` (pointing at where eld is checked out):

```sh
#!/bin/sh
exec node /path/to/eld/packages/google/src/bin.ts "$@"
```

Make it executable (`chmod +x ~/.local/bin/eld-google`) and confirm `~/.local/bin` is on `PATH`.

## 3. Configure `eld.json`

Load the composable pi extensions (`src/calendar.ts` and/or `src/mail.ts`) and the `google` skill in the sessions that
should use them. Load both in full private sessions, or only `src/calendar.ts` in shared group chat sessions that should
not have `bash` or Gmail access. (Sessions without the extensions can still call `eld-google` if they have `bash`.) Add
the sensor to watch the inbox and calendars:

```json
{
  "sessions": {
    "main": {
      "extensions": [
        "/path/to/eld/packages/google/src/calendar.ts",
        "/path/to/eld/packages/google/src/mail.ts"
      ],
      "skills": ["/path/to/eld/packages/google/skills/google"]
    },
    "proactive": {
      "extensions": [
        "/path/to/eld/packages/google/src/calendar.ts",
        "/path/to/eld/packages/google/src/mail.ts"
      ],
      "skills": ["/path/to/eld/packages/google/skills/google"]
    },
    "group": {
      "tools": [
        "calendar_list",
        "calendar_get",
        "calendar_create",
        "calendar_update",
        "calendar_delete",
        "calendar_rsvp"
      ],
      "extensions": ["/path/to/eld/packages/google/src/calendar.ts"],
      "skills": ["/path/to/eld/packages/google/skills/google"]
    }
  },
  "packages": {
    "google": {
      "module": "/path/to/eld/packages/google/src/eld.ts",
      "config": {
        "calendars": ["primary"],
        "mailEvery": 2,
        "calendarEvery": 5
      }
    }
  }
}
```

- `calendars`: list `"primary"` and any shared calendar addresses to watch.
- `mailEvery` / `calendarEvery`: polling intervals in minutes (defaults: `2` and `5`).
- On its first start, the sensor records the current state without emitting old mail or events.

## 4. Wake a job on Google signals (optional)

The sensor emits four signals (each has a guide in `packages/google/signals/`):

| Signal            | When                                                            |
| ----------------- | --------------------------------------------------------------- |
| `google/mail`     | A message arrives in the inbox                                  |
| `google/calendar` | An event on a watched calendar is created, changed or cancelled |
| `google/upcoming` | A timed event starts in four hours                              |
| `google/ended`    | A timed event's scheduled end passes                            |

Example job at `~/.eld/jobs/proactive.md` (combine with any other signals you use, such as `ontology/remind`, plus
`eld/held`):

```markdown
---
on: [google/mail, google/calendar, google/upcoming, google/ended, eld/held]
session: proactive
fresh: true
---

Something arrived or came due. Read what woke you, follow it into your notes, open tasks, calendar and recent mail for
context and cross-source connections, and decide following the eld skill's proactive reference whether to text the
person now. Record a decision for each subject with `decide`.
```

See the `eld` skill's `proactive` reference for pairing this with morning and evening briefs (including next-day prep)
and optional standing rules such as proactive focus blocks.

## 5. Verify

1. Run `eld-google mail labels` and `eld-google calendar list` — both should print JSON.
2. Run `eld check`.
3. Run `eld restart` (or have the person run `eld install` if the daemon isn't installed yet).
