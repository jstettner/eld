# Signals

A signal says something happened: a package's pi extension or eld extension emits it, and jobs that want its kind
wake. Jobs that wake on signals run when something happened, not on a clock.

## A signal

| Field     |                                                                                                                                                                                                 |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`    | `<package>/<name>`, such as `ontology/remind`. A package emits only kinds under its own name.                                                                                                   |
| `at`      | When it's due: now for something that happened, later for a timer.                                                                                                                              |
| `key`     | Optional. Emitting the same kind and key again replaces the one still waiting.                                                                                                                  |
| `subject` | Optional. The thing in the person's life it's about, as `<source>:<id>` (`gmail:<account>/<id>`, `vault:tasks/<note>.md`). Kinds can share one. eld keeps the last decision about each subject. |
| `data`    | References (commits, paths, ids), never message content. Read the content through the session's own tools.                                                                                      |

Waiting signals are files in `signals/` under eld's home. Don't edit them.

## A job that wakes on signals

```markdown
---
on: [ontology/remind]
session: proactive
---

Decide whether the person should hear about what woke you, and text them if so.
```

- `on` lists the kinds it wakes on.
- `on` replaces `cron` and `every`; a job has one of the three.
- Every due signal goes to each job that wants it. Signals that arrive while the job runs wait for its next run, and
  a run takes everything waiting at once.
- A failed run keeps its signals and tries again no sooner than five minutes later.
- A due signal no job wants is dropped; `eld.log` says `signals no job wanted` with their kinds.
- `eld jobs` shows each signal job's kinds and how many signals wait for it. `eld run <job>` runs it now without
  them.

## Calibration

A run woken by signals gets a "What woke you" section listing each signal, and for each kind:

- **its guide**, shipped by the package that emits it: what the signal means and how to read its data. A package
  declares one in its `package.json`: `"eld": { "signals": { "<name>": { "guide": "signals/<name>.md" } } }`.
- **the person's notes for it**, `calibration/<package>/<name>.md` under eld's home, and `calibration/general.md` for
  what holds across kinds: what they want done with these signals, learned from their feedback.

Read what exists before deciding, and see [proactive](proactive.md) for how to decide. Write the person's notes only from their feedback, and keep each one short:
an example, what it taught, and how explicit they were. eld never writes them itself. They're backed up with the
rest of eld's home.
