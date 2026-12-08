# google/calendar

An event was created, changed or cancelled on a calendar eld watches.

- `data.calendar` is the calendar's address, `data.id` the event's, `data.status` `confirmed`, `tentative` or
  `cancelled`. Read it with `eld-google calendar get <id> --calendar <calendar>`; a cancelled event may no longer be
  readable.
- Its subject is `gcal:<id>`, the same for the event's `google/upcoming` and `google/ended`, so what was decided
  about the event before shows here.
- A change only says the calendar changed: not that a meeting happened, or that anyone agreed to it. Still update the
  current-state prose of the relevant person or company note when a scheduled or rescheduled meeting supersedes stale
  context (not only a Log bullet).
- An event eld created or changed itself comes back as a signal too. Recognize it (organizer, a matching note or
  task) and don't report your own change back or ask the person to RSVP to your own proposal. If the person declined a
  tentative block eld created, follow their calendar rules (typically remove the declined block quietly and don't
  re-propose the same slot).
