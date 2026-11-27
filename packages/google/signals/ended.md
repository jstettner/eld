# google/ended

A timed event's scheduled end passed.

- `data` names the event as for `google/upcoming`. Read it with `eld-google calendar get`.
- Its subject is `gcal:<id>`, shared with the event's other signals: a heads-up you already sent shows as its last
  decision.
- The end passing doesn't prove the meeting happened, who came, or what was decided. Don't record outcomes you have no
  evidence for.
- Reconcile what you can: the notes and tasks about its people and subject, a follow-up the person explicitly took on,
  a task whose `Remind:` was waiting for this event, a preparation task that is now moot. Change a task's status only
  on evidence.
- A short "that's done" text is worth it only when the event resolved something you were actively tracking for them.
  Otherwise stay silent.
