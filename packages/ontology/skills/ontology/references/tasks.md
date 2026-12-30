# Tasks

- A real commitment gets one note in `tasks/` with a `Status:` line; omit `## Log` until there is a real dated bullet.
- When the user says work is done, cancelled, or superseded, update the task's status and Log in the same turn, verify the note, and then acknowledge.
- Resolve relative deadlines against the current local date and time. A useful reminder is a concrete `Remind:` timestamp with an explicit UTC offset, never prose like "after the meeting". `Due:` records a deadline and never triggers a text; only `Remind:` fires `ontology/remind`. For any reminder request or time-specific commitment, write `Remind:`, read the task back to verify the date, time, and offset before confirming, and update and verify `Remind:` when rescheduling. When it's tied to a calendar event, log the event's source reference, and recalculate the reminder if the event moves.
- There's no global task list. Answer "what do I need to do" from `Status:` scans, `Due:`/`Remind:` values, tags, and backlinks.
- When asked about the status of a task involving an external exchange (sending a message, awaiting a reply, or checking a delivery), check the session's live communication or source tools in addition to the task note rather than assuming no reply or closing the task from the note alone.
- To close a task, edit it in place: set `Status: done`, clear `Remind:`, add a final outcome bullet, and rewrite the body to say how it ended. Leave it in `tasks/` under its own name. Don't delete, move, rename, or archive it in the same turn: done tasks archive automatically after 24 hours, and the nightly dream decides what to fold or retire.
- When a new plan replaces a task ("forget the call, we'll do it over email"), close the old task as above, saying what replaced it. If the new plan is itself something the user committed to, give it its own new task. Never rename or rewrite the old task into the new one.

## One task per outcome

Would the user write it on their own list? "Decide on the new hire" qualifies; "reply to Ben about Wednesday" doesn't. A request, reply, reschedule, or follow-up within an ongoing thread is a dated Log bullet on the existing task for that outcome, or on the subject's note when no task exists. A hiring process is one task per candidate, with the next action in its opening prose and one `Remind:` for the next check-in. Multi-round reviews and vendor issues work the same way.
