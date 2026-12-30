---
name: backup
description: Set up and run @eld/backup to back up eld to a private git remote on a schedule, maintain its include list when creating or editing non-secret config files outside ~/.eld and core pi config, or export and restore redacted tar archives. Use when the person wants automated backups, asks how backups work, wants to export or restore an eld account, or when you create or edit an extension or tool config file outside ~/.eld and core pi files.
---

# Backup

`@eld/backup` backs eld up to a private git remote on a schedule inside the daemon, and ships `eld-backup` for manual
snapshots, status checks, and tar export/import.

## Setup

Add `backup` under `packages` in `eld.json`:

```json
{
  "packages": {
    "backup": {
      "module": "/path/to/eld/packages/backup/src/eld.ts",
      "config": {
        "to": "https://github.com/<person>/eld-backup.git",
        "token": { "secret": "backup-token" },
        "every": 240
      }
    }
  }
}
```

| Key       |                                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `to`      | A private git repository, over HTTPS. It holds your config, memory, calibration, and package data, so it must be private.            |
| `token`   | A fine-grained token for that one repository, with only Contents: read and write, saved as a secret (`eld secret set backup-token`). |
| `every`   | Minutes between backups. Default 240.                                                                                                |
| `include` | Optional list of extra files or directories relative to `~` (such as `.pi/agent/web-search.json`), copied as-is without redaction.   |

Put `eld-backup` on `PATH` (for example `~/.local/bin/eld-backup`):

```sh
#!/bin/sh
exec node /path/to/eld/packages/backup/src/bin.ts "$@"
```

Make it executable (`chmod +x ~/.local/bin/eld-backup`).

The daemon backs up right away the first time, then every `every` minutes after the last run, committing only when
something changed.

## Setting up the remote (the person)

These steps belong to the person:

1. Create a private repository.
2. Create a fine-grained token: that repository only, Contents: read and write, nothing else.
3. Add a ruleset to the repository (Settings → Rules → Rulesets) for all branches that blocks force pushes and
   deletions. With it, eld can only add commits, so no mistake can erase an earlier backup.
4. Save the token with `eld secret set backup-token`; add `packages.backup` to `eld.json`, run `eld check`, and run
   `eld restart`.

## What's in a backup

| In the backup                      | From                                                                                                                                                                                                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `snapshot/home/`                   | eld's home: `eld.json`, `jobs/`, `state.json`, `calibration/`, `signals/`, `decisions.jsonl`, `memory/`, `workspaces/`, `packages/`, and whatever else is there, except `eld.log`, `eld.sock`, `secrets.json`, `sessions/`, and `runs/`                |
| `snapshot/pi/`                     | `APPEND_SYSTEM.md` (the soul), `SYSTEM.md`, `settings.json`, `keybindings.json`, redacted `models.json` and `mcp.json`, and user-authored `extensions/`, `skills/`, `prompts/`, `themes/` (without nested `.git` or `node_modules`) from `~/.pi/agent` |
| `snapshot/extra/<package>/<name>/` | what packages declare, such as ontology's vault, without its `.git`                                                                                                                                                                                    |
| `snapshot/included/<path>`         | extra files or directories listed in `packages.backup.config.include` (relative to `~`, copied verbatim without nested `.git` or `node_modules`)                                                                                                       |
| branches `<package>/<name>/*`      | that folder's git history                                                                                                                                                                                                                              |

Never in it: `secrets.json`, `eld.log`, `eld.sock`, `sessions/`, `runs/`, pi's logins (`~/.pi/agent/auth.json`, `oauth.json`, `mcp-auth.json`), and transient pi
files (`models-store.json`, logs, locks, `bin/`, `npm/`, `git/`, `tmp/`, `sessions/`, `trust.json`, `crashes.json`).
Secret references in `eld.json` and indirect references (`!command`, `$VAR`, `${VAR}`, `Bearer ${VAR}`) in
`models.json` and `mcp.json` are kept as written; literal secrets in `eld.json`, `models.json`, and `mcp.json` are
replaced with `"<redacted>"`. If a package's config, `models.json`, or `mcp.json` can't be read or parsed, the backup
fails rather than risk copying a secret.

Packages declare their own data in their `package.json`, with `path` relative to the account's home:

```json
"eld": { "backup": [{ "name": "vault", "path": "ontology" }] }
```

## Maintaining `include`

Whenever you create or edit a durable, non-secret config file outside `~/.eld` and the built-in pi files listed above
(for example a third-party pi extension config like `~/.pi/agent/<ext>.json` or a tool config under `~/.config/`),
check whether `packages.backup.config.include` in `eld.json` already covers it:

- **Add it** (as a path relative to `~`, such as `.pi/agent/web-search.json`) only if the file contains no literal
  secrets — `include` copies files verbatim without redaction. Never add credential files, tokens, or configs with
  inline API keys (use environment variable references first, or leave the file out).
- **Remove stale entries** if you delete or stop using a previously included config file.
- Run `eld check` after editing `eld.json`, and `eld restart` if you changed `packages.backup.config`.

## Checking on it

- `eld-backup status`: where it backs up, the last run and its result, the next run.
- `eld-backup run`: back up now.
- `eld.log` has `backed up` and `backup failed` with the reason.
- The clone is `~/.eld-backup/repo`; the last run is `~/.eld-backup/last.json`.

## Restoring

`eld-backup export` writes the same backup as a tar archive to stdout; `eld-backup import` restores one from stdin into
an account eld hasn't set up yet, cloning declared folders from their history and laying their latest files over them.
Then the person puts back their secrets (`eld secret set`) and pi's login.

From the git backup, on the machine to restore to:

1. `git clone <remote> /tmp/eld-restore`
2. For each declared folder: `git -C /tmp/eld-restore bundle create /tmp/eld-restore/snapshot/extra/<package>/<name>.bundle 'refs/remotes/origin/<package>/<name>/*'`
3. `tar -C /tmp/eld-restore/snapshot -cf - . | eld-backup import`
