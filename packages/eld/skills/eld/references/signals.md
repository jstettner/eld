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

## Decisions about subjects

When a signal names a subject, eld keeps the last decision about it in `decisions.jsonl` under its home, and "What
woke you" shows it. Record one for each subject a run handles, with the `decide` tool:

- `told` or `asked`: you texted them about it. `send_message` with `about` records `told` for you, and refuses a
  second text about a subject nothing new has arrived on since. Pass the subject of the specific item or occurrence
  being reported (`gmail:<account>/<id>`, `vault:tasks/<note>.md`, or `vault:topics/<list>.md#<item>`), not a standing
  collection or hub note when reporting one member of it.
- `held`: it can wait. The `held` tool lists what's held, for a brief or a later run to pick up. With `until`, eld
  emits an `eld/held` signal for the subject at that time; a job that wants it lists `eld/held` in `on`.
- `silent`: it doesn't need them. A run that decides nothing about a subject it took leaves it `silent`.

A later decision about the subject replaces a pending `eld/held`. Decisions older than 30 days are dropped, except
what's held.

## Calibration

A run woken by signals gets a "What woke you" section listing each signal, and for each kind:

- **its guide**, shipped by the package that emits it: what the signal means and how to read its data. A package
  declares one in its `package.json`: `"eld": { "signals": { "<name>": { "guide": "signals/<name>.md" } } }`.
- **the person's notes for it**, `calibration/<package>/<name>.md` under eld's home, and `calibration/general.md` for
  what holds across kinds: what they want done with these signals, learned from their feedback.

Read what exists before deciding, and see [proactive](proactive.md) for how to decide. Write the person's notes only from their feedback, and keep each one short:
an example, what it taught, and how explicit they were. eld never writes them itself. They're backed up with the
rest of eld's home.
