# google/calendar

An event was created, changed or cancelled on a calendar eld watches.

- `data.calendar` is the calendar's address, `data.id` the event's, `data.status` `confirmed`, `tentative` or
  `cancelled`. Read it with `eld-google calendar get <id> --calendar <calendar>`; a cancelled event may no longer be
  readable.
- A change only says the calendar changed: not that a meeting happened, or that anyone agreed to it.
- An event eld created or changed itself comes back as a signal too. Recognize it (organizer, a matching note or
  task) and don't report your own change back.
