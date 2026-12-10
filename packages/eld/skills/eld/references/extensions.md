# Extensions and skills

eld loads only what `eld.json` lists:

| Kind          | Listed in                | What it is                                                                                                                                                                      |
| ------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pi extension  | a session's `extensions` | A pi extension module: tools, hooks, prompt sections. Any pi extension works.                                                                                                   |
| skill         | a session's `skills`     | A folder with a `SKILL.md`, read when relevant. eld's own `eld` skill always loads.                                                                                             |
| MCP server    | a session's `mcp: true`  | pi's MCP servers from `~/.pi/agent/mcp.json`, enabled only on sessions that opt in. See [configuration](configuration.md).                                                      |
| eld extension | `packages.<name>.module` | A module whose default export is made with eld's `Extension.make`. It runs inside the service, so it can host a server, such as a webhook receiver, which a pi extension can't. |
| sensor        | `packages.<name>.module` | A module whose default export is made with `Extension.sensor`. It runs inside the service with no session, and emits signals named after itself (`google/mail`).                |

Shipped packages live alongside `packages/eld` (the path named in your `eld` prompt section). Each package ships a
skill at `skills/<name>/SKILL.md` (with a `references/setup.md` when runtime usage and setup are separate) describing
what it provides and how to configure it.

A package can ship more than one component: BlueBubbles has an eld extension (`src/eld.ts`, the listener), a pi
extension (`src/extension.ts`, the `send_message` tool) and a skill; ontology ships skills and two pi extensions:
`reminders.ts` for every session that edits its vault, and `extension.ts` for the dream.

## Bringing your own

Any path works: a pi extension or skill from anywhere eld can read, or an eld extension module. External packages can
import `@eld/sdk` for `Extension.sensor`, `Extension.config`, `Extension.storage`, `Extension.runtime`, `Home`,
`SecretsFile`, and signal schemas without depending on the eld daemon. When an external package's npm name differs from
its sensor name, set `"eld": { "name": "<sensor-name>", "signals": { ... } }` in its `package.json`. Code you can write
to is code you can change, so a person who wants extensions out of the agent's reach keeps them somewhere eld can only
read.

## Writing an eld extension

```ts
import { Extension } from "eld"

export default Extension.make({
  name: "my-channel",
  channel: "Your reply is sent as …",
  config: MyConfig,
  run: (config, eld) => /* listen, and call eld.turn({ session, thread, message: { text, images } }) for each message */,
  send: (config, notes, to, text) => /* send text to someone, then notes.note(session, thread, text) */
})
```

- `config` is a schema; eld decodes the listener's `config` with it.
- `run` receives `turn`, which answers a message in its thread and returns the reply, and `note`, which records a
  message sent from elsewhere in a thread.
- `channel`, if given, is added to the prompt of that listener's chats.
