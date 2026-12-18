# apple-reminders/completed

A reminder was marked completed on an allowlisted Apple Reminders list.

- `data.id` is the reminder's id and `data.list` is the list name. Read it with `reminders_list` using
  `includeCompleted: true` and `list: data.list`, then match `data.id`.
- Its subject is `apple-reminders:<id>`, so any prior decision about the same reminder shows here.
- Completions made by eld itself through `reminders_complete` are suppressed by the sensor, so this signal reflects a
  change made outside eld.
- Evidence caveat: checking off a reminder proves the reminder item was checked off, not that a larger project or
  multi-step commitment is finished. Follow the reminder's title, notes, and URL into whatever notes or task records the
  session can read before changing anything.
- Follow any loaded local skill and calibration notes for how to reconcile completions and when to clarify ambiguity.
  Safe default when none apply: update records only on clear evidence, don't mutate Reminders unless standing rules
  allow it, and stay silent unless clarifying ambiguity or following up on something actively tracked.
