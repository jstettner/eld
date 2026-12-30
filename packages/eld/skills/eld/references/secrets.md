# Secrets

Passwords and tokens live in `secrets.json` in eld's home (mode 600), not in `eld.json`. `eld.json` refers to them by
name, so it can be read, shown and backed up whole.

**Never read `secrets.json`, and never repeat a secret's value**, not even partly or to confirm it. Likewise, never
inspect credential or `apiKey` fields in configuration files when answering questions about setup or configuration.
Anything you read lands in this conversation's transcript, which is kept and backed up.

## Referring to a secret

Anywhere in `eld.json`, an object that is exactly `{ "secret": "<name>" }` stands for that secret's value:

```json
"packages": {
  "backup": {
    "config": { "to": "https://github.com/<person>/eld-backup.git", "token": { "secret": "backup-token" } }
  }
}
```

```json
"config": { "session": "imessage", "password": { "secret": "bluebubbles-password" }, "allow": ["+15551234567"], "owner": "+15551234567" }
```

eld fills references in when it reads `eld.json`. A reference to a secret that isn't saved stops `eld.json` from
loading, with an error naming the secret (never a value). A plain value in `eld.json` still works, but use a
reference.

## Saving one

The person does this, not you: tell them the command, then add the reference to `eld.json` yourself.

| Command                    | Does                                                                         |
| -------------------------- | ---------------------------------------------------------------------------- |
| `eld secret set <name>`    | Asks for the value without showing it, or reads it from stdin, and saves it. |
| `eld secret list`          | Lists the names of saved secrets, never their values. You can run this.      |
| `eld secret remove <name>` | Removes a secret.                                                            |

Names are lowercase letters, digits and dashes, such as `backup-token`.

## Backups

`secrets.json` is never backed up. After a restore, the person saves each secret again; `eld secret list` and the
references in `eld.json` show which are needed.
