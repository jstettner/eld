# google/upcoming

A timed event starts in about four hours. It hasn't started.

- `data.start` and `data.end` are the event's times (with offsets), `data.calendar` and `data.id` say where to read
  it: `calendar_get` or `eld-google calendar get <id> --calendar <calendar>`. Say times in the person's zone, and never
  "starting now".
- Its subject is `gcal:<id>`, shared with the event's `google/calendar` and `google/ended` signals.
- Follow who's coming and what it's about into whatever notes, tasks, and recent mail the session can read to surface
  conflicts, open commitments, loose ends, or preparation that still has time to act.
- Safe default: stay silent for routine events with nothing to prepare, and don't send a redundant heads-up for a block
  eld itself organized (`organizer`). Text only when an early heads-up keeps a real option open, unless a loaded local
  skill or calibration note says otherwise.
- Follow any loaded local skill for standing rules on bot-owned blocks or shifting reminders around upcoming events.
  Don't modify events unless asked or standing rules allow it.
- An event moved or added late may wake you with less than four hours to go.
