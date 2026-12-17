# apple-reminders/added

A new open reminder was added to an allowlisted Apple Reminders list.

- `data.id` is the reminder's id and `data.list` is the list name. Read it with `reminders_list` using `list: data.list`,
  then match `data.id`.
- Its subject is `apple-reminders:<id>`, so any prior decision about the same reminder shows here.
- Check the session's notes, calendar, and open context to see what the reminder relates to.
- Capture anything durable where it belongs quietly and record `silent` (or `held` if it belongs in the next brief).
- Only ask (`asked`) with one concise question when something genuinely blocks action or is ambiguous.
- Reminders added by eld itself through `reminders_add` are suppressed by the sensor, so this signal reflects an item
  added outside eld.
