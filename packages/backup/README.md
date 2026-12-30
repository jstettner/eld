# @eld/backup

Scheduled git backups and redacted tar export/import for eld:

- **A daemon sensor (`src/eld.ts`)**: runs inside eld on a schedule, staging `~/.eld`, pi config and user resources
  (`APPEND_SYSTEM.md`, `SYSTEM.md`, `settings.json`, `keybindings.json`, redacted `models.json` and `mcp.json`, plus
  `extensions/`, `skills/`, `prompts/`, `themes/`), any folders declared by packages (like `~/ontology` with its git
  history), and any extra paths listed in `include` into a private git remote.
- **`eld-backup` CLI (`src/bin.ts`)**: `run`, `status`, `export`, and `import`.
- **The `backup` skill (`skills/backup`)**: teaches sessions how to set up, inspect, and restore backups.

## Setup

Add `backup` under `packages` in `~/.eld/eld.json`:

```json
{
  "packages": {
    "backup": {
      "module": "/opt/eld/packages/backup/src/eld.ts",
      "config": {
        "to": "https://github.com/<person>/eld-backup.git",
        "token": { "secret": "backup-token" },
        "every": 240
      }
    }
  }
}
```

| Key       |                                                                                                                 |
| --------- | --------------------------------------------------------------------------------------------------------------- |
| `to`      | Private git remote URL over HTTPS                                                                               |
| `token`   | Fine-grained token for that repo (`Contents: read and write`), saved with `eld secret set backup-token`         |
| `every`   | Minutes between backups, default `240`                                                                          |
| `include` | Optional list of extra files or directories relative to `~` (e.g. `.pi/agent/web-search.json`), copied verbatim |

Put a thin wrapper on your `PATH` (for example `~/.local/bin/eld-backup`):

```sh
#!/bin/sh
exec node /opt/eld/packages/backup/src/bin.ts "$@"
```

Secrets (`secrets.json`), transcripts (`sessions/`, `runs/`), pi logins (`auth.json`, `oauth.json`, `mcp-auth.json`),
and transient pi caches/binaries are never backed up, and literal secrets in `eld.json`, `models.json`, and `mcp.json`
are redacted before staging. See [`skills/backup/SKILL.md`](skills/backup/SKILL.md) for remote ruleset setup and restore
steps.
