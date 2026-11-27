# Jobs

A job is a markdown file in `jobs/`: frontmatter for when it runs, the body for its prompt. Its file name, without
`.md`, is its name: lowercase letters, digits and dashes.

```markdown
---
cron: "0 7 * * 1-5"
zone: America/New_York
session: briefing
---

Read today's calendar and texts, and text the person a short plan for the day.
```

| Key       |                                                                                                                                                                                                                                                                       |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cron`    | A cron expression. Runs in `zone` if given, otherwise in `eld.json`'s `zone`, otherwise the machine's.                                                                                                                                                                |
| `zone`    | An IANA time zone for `cron`.                                                                                                                                                                                                                                         |
| `every`   | Minutes between runs. Use either `cron` or `every`, not both; `every` takes no `zone`.                                                                                                                                                                                |
| `on`      | Signal kinds to wake on, instead of `cron` or `every`. See [signals](signals.md).                                                                                                                                                                                     |
| `session` | A session from `eld.json`. Runs continue its one conversation unless `fresh`. Leave it out for a fresh session each run, with no extensions or skills beyond eld's own. Never `main`.                                                                                 |
| `fresh`   | `true` to start a new conversation every run while keeping the session's extensions, skills and model. Needs `session`. Use it for jobs woken often, where history would only slow each run down; they keep their memory in the vault and the person's notes instead. |
| `cwd`     | An absolute directory to run in. Defaults to the account's home.                                                                                                                                                                                                      |

## How jobs run

- The service checks every 30 seconds and starts whatever is due. A job that's still running isn't started again;
  two jobs in the same session wait for each other.
- A new job is first seen, then runs at its next scheduled time; it doesn't run immediately. `eld run <job>` runs it
  now.
- A job's final message is only logged into its session's conversation. To tell the person something, the job must
  send it, with a tool such as `send_message` from a listener's extension.
- Runs without a `session` go to `runs/<job>/`, one conversation per run.

## When a job doesn't run

1. `eld check` reports every job file it can't read, with the reason (a bad frontmatter key, an unknown session, a
   cron expression or zone that doesn't parse), and lists the rest with when each runs next.
2. `eld.log` has `job started`, `job finished` and `job failed` with the reason, and `skipping a job` when its session
   isn't in `eld.json`.
3. The run's conversation is in `sessions/<session>/` or `runs/<job>/`.
