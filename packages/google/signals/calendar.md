# google/calendar

An event was created, changed or cancelled on a calendar eld watches.

- `data.calendar` is the calendar's address, `data.id` the event's, `data.status` `confirmed`, `tentative` or
  `cancelled`. Read it with `calendar_get` or `eld-google calendar get <id> --calendar <calendar>`; a cancelled event
  may no longer be readable.
- Its subject is `gcal:<id>`, shared with the event's `google/upcoming` and `google/ended`, so what was decided about
  the event before shows here.
- A change only says the calendar changed: not that a meeting happened, or that anyone agreed to it. When verified
  schedule facts supersede stale context in notes or records the session keeps, bring current-state prose up to date
  rather than only appending history.
- An event eld created or changed itself comes back as a signal too. Recognize it (`organizer`, or a matching note or
  task) so you don't report your own change back or ask the person to RSVP to your own proposal.
- Follow any loaded local skill or calibration notes for standing calendar rules (such as handling declined or moved
  bot-owned blocks). By default, don't mutate calendar events unless asked or standing rules allow it.
