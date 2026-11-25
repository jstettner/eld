# AGENTS.md

Before reporting a change, run `bun run check`, `bun run lint`, and the tests it affects (`bun run test:affected`, or
`bunx vitest run <paths>`), all from the repo root. The pre-commit hook (`.githooks/pre-commit`) repeats the checks
and affected tests; fix whatever it reports and commit again. `test:affected` uses Vitest's `--changed` against the
working tree (staged, unstaged and untracked files), not a result cache, and can miss deleted dependencies and inputs
read outside the import graph. CI is authoritative, not the local hook. Use `bun run test` for the full suite.

## When a rule gets in the way

The rules in this file aren't fixed. If one of them, or a limitation (an upstream bug, a platform constraint, a
tool), keeps you from the idiomatic pattern, don't work around it silently. Tell the user the idiomatic pattern
and what blocks it. Once they agree, update the code and this file.

## Writing code

Before writing, changing, or planning code in `packages/` (including design discussions, outlines and plans),
invoke the `idiomatic-effect` skill (`.agents/skills/idiomatic-effect/SKILL.md`). It holds how code is written here:
where code goes, errors, data, names, tests, and comments. Run its checklist before reporting work as done.

Lint (`bun run lint`) enforces much of it: oxlint with the vendored `anti-slop` plugins (`tools/oxlint/anti-slop`,
not our source) and our own `eld` plugin (`tools/oxlint/eld`), dprint, and knip. A rule of ours lives in
`tools/oxlint/eld/rules/` with a test in `tools/oxlint/eld/test/`, and `happy-path.test.ts` lints each rule's
recommended fix with the repo's own config, so a fix one rule recommends never trips another.

## Comments

Code carries no comments. The only ones that stay are Comment Sicko's keep list
(`.agents/skills/no-comments/comment-sicko.md`): license headers, behaviour forced by something outside the repo that
we can't reshape, `dprint-ignore`, a lint suppression whose rule is wrong or that `eld/require-wire-contract-reason`
asks a reason for, a doc comment on a published package's public API, and an issue link for a constraint the code
can't express. A surprise in our own code is not a reason for a comment: rename, extract, type or restructure it until
it isn't one. A constraint someone wants kept (`do not remove`) becomes a type, a test or a lint rule, not prose.

Before reporting a change that adds a comment, run the `no-comments` skill (`.agents/skills/no-comments/SKILL.md`) on
the change. It may spawn its subagent without asking. JSON config (`tsconfig*.json`, `.oxlintrc.json`, `knip.jsonc`)
follows the same rule.

## Delegated work

Spawn subagents only when the user or a skill (`no-comments`) asks for them, never on your own initiative.

When an agent hands implementation to a subagent, it doesn't report the result until a separate, read-only reviewer
has checked the diff against this file and the `idiomatic-effect` skill. The review is one round, not a loop: the
reviewer checks the diff once, the implementer fixes the findings, and nobody reviews the fixes again. The delegating
agent then re-runs `bun run check`, `bun run lint`, and the affected tests itself before reporting.

## Architecture rules

eld runs pi agents unattended: on a schedule, and in reply to messages (iMessage through BlueBubbles). It is one
always-on daemon per account, which a CLI and a pi extension talk to.

- `@eld/core` is platform-free: it imports only `effect`, never `node:*`, pi, or a provider's client. It holds the
  schemas, every decision as a pure function (when a job runs: `Trigger.plan`), SQL functions over Effect's
  `SqlClient`, and the control API's contract (`HttpApi`), which the daemon serves and the CLI and the extension call.
  Core never names a provider: it sees only the capability (a `Messages` service that sends and receives), and a
  provider's decisions stay pure in the host package, beside its adapter.
- `@eld/daemon` is the host, on Node. It runs pi sessions through pi's SDK, the BlueBubbles adapter (its wire
  format and decisions pure in `BlueBubbles/`, beside the client that does the I/O), storage on SQLite
  (`@effect/sql-sqlite-node`), the control API over a unix socket in the account's home, and its own launchd install.
  It is the only package that imports pi's SDK. It reads the binding, calls core, and does the I/O itself.
- `@eld/cli` (npm `eld`) is the `eld` command: a client of the control API, on Node. It imports only core, `effect`,
  `@effect/platform-node` and Node's built-ins, never the daemon.
- `packages/extension` is a pi package: the tools an agent calls (`send_message`, `schedule`), each a call to the
  control API. It imports core only by the subpaths of the modules that contract is made of, so it carries none of
  core's SQL, plus pi's extension types.

Each package is added when its first module is. Nothing personal lives in the repo: a person's skills, memory,
prompts, allowlist and keys live in their account's config, which the daemon reads.

The daemon runs agents as whoever it runs as. It is meant to run in an account of its own with nothing else in it
(README, "Isolation"); never widen what it can reach to make a feature work, and say so when a feature needs more.

Message content (what a person texts, an agent's reply, a tool's output) never goes in a log line, a span annotation,
or an error message we keep. It lives only in pi's session files and the daemon's message store.

## Commits

Conventional commits, scoped by package (`feat(core): …`, `fix(daemon): …`, `chore(lint): …`). The subject says
what the change does, in the imperative, lowercase.

## Reference source (`reference/`)

`bun install` clones read-only upstream source into the gitignored `reference/` (`scripts/sync-reference.ts`, pinned
by `scripts/reference.json`): Effect at the catalog's version, and pi. Read them as the source of truth for APIs and
idioms, not web docs or memory. `bun run reference:sync` re-syncs and fails loudly. Nothing builds against them, and
nothing in them is edited.
