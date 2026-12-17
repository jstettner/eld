# google/ended

A timed event's scheduled end passed.

- `data` names the event as for `google/upcoming`. Read it with `calendar_get` or `eld-google calendar get`.
- Its subject is `gcal:<id>`, shared with the event's other signals: a heads-up you already sent shows as its last
  decision.
- The end passing doesn't prove the meeting happened, who came, or what was decided. Don't record outcomes or close
  tasks without evidence.
- Reconcile what your session has evidence for: update stale current-state prose on relevant notes when the scheduled
  event has passed (noting when its outcome isn't recorded yet), and follow any loaded local skill or calibration notes
  for post-event workflows (such as follow-ups on accepted or unaccepted work blocks, cleanup, or shifting waiting
  reminders).
- Safe default when no local skill or calibration note overrides it: stay silent unless the event resolved something
  you were actively tracking for the person, and don't modify calendar events unless standing rules allow it.
