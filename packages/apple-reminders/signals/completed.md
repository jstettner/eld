# apple-reminders/completed

A reminder was marked completed on an allowlisted Apple Reminders list.

- `data.id` is the reminder's id and `data.list` is the list name. Read it with `reminders_list` using
  `includeCompleted: true` and `list: data.list`, then match `data.id`.
- Its subject is `apple-reminders:<id>`, so any prior decision about the same reminder shows here.
- Follow the reminder's title, notes, and URL into whatever context, task lists, or notes the session can read.
- When the check-off unambiguously finishes what it refers to, update your records quietly and record `silent`.
- If there is genuine ambiguity about whether a broader commitment is complete or what follow-up remains, ask one
  concise question and record `asked`.
- Completions made by eld itself through `reminders_complete` are suppressed by the sensor, so this signal reflects a
  change made outside eld.
