# Tasks

- A real commitment gets one note in `tasks/` with a `Status:` line.
- When the user says work is done, cancelled, or superseded, update the task's status and Log in the same turn, verify the note, and then acknowledge.
- Resolve relative deadlines against the current local date and time. A useful reminder is a concrete `Remind:` timestamp, never prose like "after the meeting". When it's tied to a calendar event, log the event's source reference, and recalculate the reminder if the event moves.
- There's no global task list. Answer "what do I need to do" from `Status:` scans, `Due:`/`Remind:` values, tags, and backlinks.
- To close a task, set `Status: done` and add a final outcome bullet. Then decide whether it earns the archive:
  - If its durable residue fits in a line or two, write that onto the subject's note with sources and dates, repoint inbound links, and delete the task.
  - Move it to `archive/tasks/<year>/` only when it holds history a reader would open it for: an evidence chain, a decision with reasoning, a reusable checklist, a correction trail.

## One task per outcome

Would the user write it on their own list? "Decide on the backend hire" qualifies; "reply to Jeffrey about Wednesday" doesn't. A request, reply, reschedule, or follow-up within an ongoing thread is a dated Log bullet on the existing task for that outcome, or on the subject's note when no task exists. A hiring process is one task per candidate, with the next action in its opening prose and one `Remind:` for the next check-in. Multi-round reviews and vendor issues work the same way.
