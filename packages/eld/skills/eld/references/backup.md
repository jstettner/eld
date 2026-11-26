# Backup

eld decides what to back up; the operator stores it. A backup exists to recover from the agent, so the agent can't
write to it: the schedule, the destination and its credentials all belong to the operator's account.

## What's in a backup

`eld export`, run in the agent account, writes a tar archive to stdout:

| In the archive                  | From                                                                                                                                   |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `home/`                         | eld's home: `eld.json`, `jobs/`, `sessions/` (every conversation), `runs/`, `state.json`, and whatever else is there, except `eld.log` |
| `pi/`                           | `APPEND_SYSTEM.md` (the soul), `models.json` and `settings.json` from `~/.pi/agent`                                                    |
| `extra/<package>/<name>/`       | what packages declare, such as ontology's vault, without its `.git`                                                                    |
| `extra/<package>/<name>.bundle` | that folder's git history, when it's a repository                                                                                      |
| `manifest.json`                 | what's in the archive                                                                                                                  |

Never in it: pi's logins (`~/.pi/agent/auth.json`), and secrets in listener configs. eld decodes each listener's
`config` with its extension's schema and writes every value the schema marks secret as `"<redacted>"`, such as
BlueBubbles' `password`. If a config can't be decoded, the export fails rather than risk leaking it.

## Packages declare their own data

In the package's `package.json`, with `path` relative to the agent account's home:

```json
"eld": { "backup": [{ "name": "vault", "path": "ontology" }] }
```

eld finds declarations by walking up from every extension, skill and listener `eld.json` lists to the nearest
`package.json`. A package that isn't listed in `eld.json` isn't backed up.

## Scheduled backups to git

The operator runs these in their own account, not you:

| Command                                                                             | Does                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eld backup enable --account <agent account> --to <git remote> [--every <minutes>]` | Checks it can run commands as the agent account without a password and reach the remote, clones it to `~/.eld-backup/<account>/repo`, and installs a LaunchAgent that backs up every 240 minutes by default, starting now. |
| `eld backup run --account <agent account>`                                          | Backs up now: `sudo -n -H -u <account> eld export`, commits the archive to the clone's `snapshot/` if anything changed, puts declared histories on branches `<package>/<name>/*`, and pushes.                              |
| `eld backup status --account <agent account>`                                       | The remote, the schedule, and how the last run went.                                                                                                                                                                       |
| `eld backup disable --account <agent account>`                                      | Removes the LaunchAgent. The clone and the remote stay.                                                                                                                                                                    |

It needs a sudoers rule letting the operator run commands as the agent account, such as
`<operator> ALL=(<agent account>) NOPASSWD: ALL`. The remote should be private: it holds every conversation.

When the person asks about backups, check what you can see from here (the declarations and `eld export`), and give
them these commands to run as the operator. `eld backup status` only works in their account.

## Restoring

`eld import` restores an archive from stdin into an account eld hasn't set up yet, and clones declared folders from
their history before laying their latest files over them. Afterwards the person puts back what backups leave out:
listener secrets (they read `"<redacted>"` in `eld.json`) and pi's login.

From the git backup, the operator rebuilds the archive and pipes it in:

1. `git -C ~/.eld-backup/<account>/repo bundle create /tmp/<name>.bundle HEAD 'refs/heads/<package>/<name>/*'`
   for each declared folder with history, then copy the bundle into `snapshot/extra/<package>/<name>.bundle`.
2. `tar -C ~/.eld-backup/<account>/repo/snapshot -cf - . | sudo -n -H -u <account> eld import`
