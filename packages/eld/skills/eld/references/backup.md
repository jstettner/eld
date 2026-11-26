# Backup

eld backs itself up to a git remote on a schedule, from its own account. Set it up in `eld.json`:

```json
"backup": {
  "to": "https://github.com/<person>/eld-backup.git",
  "token": { "secret": "backup-token" },
  "every": 240
}
```

| Key     |                                                                                                                                 |
| ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `to`    | A private git repository, over HTTPS. It holds every conversation, so it must be private.                                       |
| `token` | A fine-grained token for that one repository, with only Contents: read and write, saved as a secret. See [secrets](secrets.md). |
| `every` | Minutes between backups. Default 240.                                                                                           |

The service backs up right away the first time, then every `every` minutes after the last run. It commits only when
something changed.

## Setting it up for the person

They do these themselves; tell them the steps:

1. Create a private repository.
2. Create a fine-grained token: that repository only, Contents: read and write, nothing else.
3. Add a ruleset to the repository (Settings → Rules → Rulesets) for all branches that blocks force pushes and
   deletions. With it, eld can only add commits, so no mistake of yours can erase an earlier backup.
4. They save the token with `eld secret set backup-token`; you add `backup` to `eld.json` with the reference, then
   restart the service.

## What's in a backup

| In the backup                      | From                                                                                                                                   |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `snapshot/home/`                   | eld's home: `eld.json`, `jobs/`, `sessions/` (every conversation), `runs/`, `state.json`, and whatever else is there, except `eld.log` |
| `snapshot/pi/`                     | `APPEND_SYSTEM.md` (the soul), `models.json` and `settings.json` from `~/.pi/agent`                                                    |
| `snapshot/extra/<package>/<name>/` | what packages declare, such as ontology's vault, without its `.git`                                                                    |
| branches `<package>/<name>/*`      | that folder's git history                                                                                                              |

Never in it: pi's logins (`~/.pi/agent/auth.json`) and `secrets.json`. References in `eld.json` are kept as written; a
secret written into `eld.json` directly is replaced with `"<redacted>"`, using the schemas that mark it secret. If a listener's
config can't be read, the backup fails rather than risk copying a secret.

Packages declare their own data in their `package.json`, with `path` relative to the account's home; eld finds it
through the extensions, skills and listeners `eld.json` lists:

```json
"eld": { "backup": [{ "name": "vault", "path": "ontology" }] }
```

## Checking on it

- `eld backup status`: where it backs up, the last run and its result, the next run.
- `eld backup run`: back up now.
- `eld.log` has `backed up` and `backup failed` with the reason.
- The clone is `~/.eld-backup/repo`; the last run is `~/.eld-backup/last.json`.

## Restoring

`eld export` writes the same backup as a tar archive to stdout; `eld import` restores one from stdin into an account
eld hasn't set up yet, cloning declared folders from their history and laying their latest files over them. Then
the person puts back what backups leave out: their secrets (`eld secret set`, for each reference in `eld.json`) and
pi's login.

From the git backup, on the machine to restore to:

1. `git clone <remote> /tmp/eld-restore`
2. For each declared folder: `git -C /tmp/eld-restore bundle create /tmp/eld-restore/snapshot/extra/<package>/<name>.bundle 'refs/remotes/origin/<package>/<name>/*'`
3. `tar -C /tmp/eld-restore/snapshot -cf - . | eld import`
