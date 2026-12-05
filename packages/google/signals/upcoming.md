# google/upcoming

A timed event starts in about four hours. It hasn't started.

- `data.start` and `data.end` are the event's times (with offsets), `data.calendar` and `data.id` say where to read
  it: `eld-google calendar get <id> --calendar <calendar>`. Say times in the person's zone, and never "starting now".
- Its subject is `gcal:<id>`, shared with the event's `google/calendar` and `google/ended` signals.
- This is a chance to prepare, not a reason to text. Don't stop at the event description: follow who's coming and what
  it's about into the session's notes, open tasks and recent mail to catch contradictions, open commitments, loose ends,
  a conflict, or something to bring, read or decide first.
- Text only when an early heads-up keeps a real option open: something to prepare, a conflict, a cross-source
  connection they'd miss, or a missing detail they can still fix. A routine or recurring meeting with nothing to prepare
  is silence.
- If the event is a focus or work block eld created itself (eld is the organizer and already told the person when
  booking it), don't send a redundant four-hour reminder or ask them to RSVP. Use the wake as a quiet check instead: if
  the underlying task is already done, clean up the block; if a real event now conflicts with it, move or remove the
  block (mentioning it only if an imminent deadline needs attention); otherwise stay silent.
- If a reminder would land during the event, consider moving it to just after.
- An event moved or added late may wake you with less than four hours to go.
