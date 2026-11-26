# Extensions and skills

eld loads three kinds of things into sessions, and only what `eld.json` lists:

| Kind          | Listed in                | What it is                                                                                                                                                                      |
| ------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pi extension  | a session's `extensions` | A pi extension module: tools, hooks, prompt sections. Any pi extension works.                                                                                                   |
| skill         | a session's `skills`     | A folder with a `SKILL.md`, read when relevant. eld's own `eld` skill always loads.                                                                                             |
| eld extension | `listeners[].module`     | A module whose default export is made with eld's `Extension.make`. It runs inside the service, so it can host a server, such as a webhook receiver, which a pi extension can't. |

A package can ship more than one: BlueBubbles has an eld extension (`src/eld.ts`, the listener) and a pi extension
(`src/extension.ts`, the `send_message` tool), and ontology ships skills and a pi extension.

## Bringing your own

Any path works: a pi extension or skill from anywhere the agent account can read, or an eld extension module. Code
the agent account can write to is code the agent can change, so the operator usually keeps extensions where the
agent can only read them, as eld's own code is.

## Writing an eld extension

```ts
import { Extension } from "eld"

export default Extension.make({
  name: "my-channel",
  channel: "Your reply is sent as …",
  config: MyConfig,
  run: (config, eld) => /* listen, and call eld.turn(thread, text) for each message */,
  send: (config, notes, to, text) => /* send text to someone, then notes.note(thread, text) */
})
```

- `config` is a schema; eld decodes the listener's `config` with it.
- `run` receives `turn`, which answers a message in its thread and returns the reply, and `note`, which records a
  message sent from elsewhere in a thread.
- `channel`, if given, is added to the prompt of that listener's chats.
