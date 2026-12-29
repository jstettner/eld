# ontology/remind

A task's `Remind:` time arrived.

- `data.path` is the task's note, relative to the vault (`tasks/<title>.md`), and the signal's subject is
  `vault:<path>`. A reminder you already texted them about, held or let go shows as its last decision.
- The reminder was set earlier, so the task may have moved on since. Read the note, its Log, and what it links to
  before deciding whether the reminder is still worth acting on.
- End every reminder wake with the task's `Remind:` cleared or moved to the next moment worth checking, even when you
  decide to say nothing now. An unchanged `Remind:` doesn't fire again.
- A task's `Due:` date or an external checklist entry is never evidence that this text was delivered; the `Remind:` wake
  is the delivery path.
- Silence isn't completion. Close the task only on evidence that it's done.
