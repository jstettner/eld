---
name: sdk
description: Write external eld extensions (sensors, pi extensions, signal guides, and secrets integration) using @eld/sdk. Use when building or updating a package outside the eld repo that integrates with eld.
---

# eld SDK (`@eld/sdk`)

`@eld/sdk` exports the extension contract that external repositories implement without depending on the `eld` daemon
or core internals:

- `Extension.sensor`: builds a daemon sensor (`~eld/Sensor`) with config validation, error wrapping, and backup
  redaction for `Schema.RedactedFromValue` fields.
- `Extension.runtime`: builds a per-session `ManagedRuntime` inside a pi extension factory and disposes it on
  `session_shutdown`.
- `Extension.storage` and `Extension.config`: let a package's pi extension locate its storage directory
  (`<ELD_HOME>/packages/<name>`) and read its own config from `eld.json` (`packages.<name>.config`) without parsing
  `eld.json` by hand.
- `Home`: Effect `Context.Service` resolving `ELD_HOME` (default `~/.eld`) and its paths (`settings`, `secrets`,
  `signals`, `root`).
- `Secrets` and `SecretsFile`: read and resolve named secrets from `~/.eld/secrets.json` without exposing secret values
  to models or logs.
- `Signal`, `SignalKind`, `Time`, `Paths`, `FileError`, `Redaction`: branded schemas shared directly with `eld`.

## Declaring signals in `package.json`

Declare signal guides (and optional backup folders) under `eld` in the extension package's `package.json`. Set
`"name"` inside `"eld"` when the sensor name differs from the npm package short name:

```json
{
  "name": "@example/my-eld-extension",
  "eld": {
    "name": "my-sensor",
    "signals": {
      "event": { "guide": "signals/event.md" }
    }
  }
}
```
