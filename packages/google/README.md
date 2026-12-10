# @eld/google

Gmail and Calendar for eld, signed in as one Google account:

- **Two composable pi extensions**: `src/calendar.ts` (Calendar tools only) and `src/mail.ts` (Gmail tools only). Load
  both in private sessions, or load only `src/calendar.ts` in shared group chat sessions that should see calendars
  without `bash` or Gmail access.
- **`eld-google`**, a command agents run with `bash`. Every command prints JSON.
- **A sensor** that watches the inbox and the calendars you list, and emits `google/mail` and `google/calendar`.
- **The `google` skill**, and a guide for each signal in `signals/`.

## Signing in

The pi extensions, `eld-google`, and the sensor read three secrets: an installed-app OAuth client and a refresh token
for the account, with the Gmail (read, modify, send) and Calendar scopes.

```sh
eld secret set google-client-id
eld secret set google-client-secret
eld secret set google-refresh-token
```

## Setup

### Pi extensions (recommended, composable)

Load the Calendar and Mail pi extensions into the sessions that should have them in `eld.json`. Because they are
separate extensions, each session gets only the capabilities it needs — for example, both in private sessions and only
Calendar in a shared group chat session with no `bash` or Gmail:

```json
"sessions": {
  "main": {
    "extensions": [
      "/opt/eld/packages/google/src/calendar.ts",
      "/opt/eld/packages/google/src/mail.ts"
    ],
    "skills": ["/opt/eld/packages/google/skills/google"]
  },
  "group": {
    "isolated": true,
    "tools": [
      "calendar_list",
      "calendar_get",
      "calendar_create",
      "calendar_update",
      "calendar_delete",
      "calendar_rsvp"
    ],
    "extensions": ["/opt/eld/packages/google/src/calendar.ts"],
    "skills": ["/opt/eld/packages/google/skills/google"]
  }
}
```

- **`src/calendar.ts`** registers `calendar_list`, `calendar_get`, `calendar_create`, `calendar_update`,
  `calendar_delete`, and `calendar_rsvp`.
- **`src/mail.ts`** registers `mail_search`, `mail_get`, `mail_thread`, `mail_attachment`, `mail_send`, `mail_reply`,
  `mail_labels`, and `mail_label`.

### CLI (`eld-google`)

For sessions that use `bash` directly, put `eld-google` on the PATH of eld's account (`~/.local/bin/eld-google`):

```sh
#!/bin/sh
exec node /opt/eld/packages/google/src/bin.ts "$@"
```

Load the skill in the sessions that should use Google:

```json
"skills": ["/opt/eld/packages/google/skills/google"]
```

### Sensor

Add the sensor under `packages` in `eld.json`:

```json
"packages": {
  "google": {
    "module": "/opt/eld/packages/google/src/eld.ts",
    "config": { "calendars": ["primary", "someone@example.com"], "mailEvery": 2, "calendarEvery": 5 }
  }
}
```

It checks mail every 2 minutes and calendars every 5 (the defaults). On its first start it records where things
stand and emits nothing, so existing mail and events don't wake anyone. A job wakes on what it emits:

```markdown
---
on: [google/mail, google/calendar, google/upcoming, google/ended]
session: proactive
---
```

| Signal            | When                                                            | `data`                           |
| ----------------- | --------------------------------------------------------------- | -------------------------------- |
| `google/mail`     | A message arrives in the inbox                                  | `id`, `threadId`                 |
| `google/calendar` | An event on a watched calendar is created, changed or cancelled | `calendar`, `id`, `status`       |
| `google/upcoming` | A timed event starts in four hours (a timer)                    | `calendar`, `id`, `start`, `end` |
| `google/ended`    | A timed event's scheduled end passes (a timer)                  | `calendar`, `id`, `start`, `end` |

The two timers cover the next two days of timed events on the watched calendars, skipping cancelled and declined
events and working locations. A moved event moves its timers, a removed one cancels them, and neither fires twice.
