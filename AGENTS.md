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

eld is to personal agents what pi is to coding agents: a minimal core that does little itself, extended by packages.
The core keeps pi sessions running unattended, wakes them on a schedule or when something happens, and decides
what each session is made of. Everything else, a channel (iMessage through BlueBubbles) first, is an eld extension.

- `packages/eld` is the core: the `eld` command and its daemon, on Node. It owns four things:
  - **Its config** (`eld.json` in eld's home): the sessions, and for each, the pi extensions and skills it loads.
    A session loads only what its entry lists, never the account's own pi extensions or skills, so what an agent can
    do is written in one place.
  - **Jobs**: a job is a markdown file (frontmatter for when it runs and which session it runs in, the body its
    prompt). eld runs each due job in its session through pi's SDK. A job runs on a schedule or on **signals**:
    files a package emits, by kind (`ontology/remind`), now or as a timer. The core delivers them and points the
    woken run at each kind's guide (shipped by its package) and the person's calibration notes; it never decides
    what a signal means.
  - **The `eld` skill**, loaded into every session: how eld works and how to configure it, and the default judgment
    for jobs woken by signals (its `proactive` reference), which the person's calibration notes override.
  - **The extension API** that eld extensions implement. It grows only with what an extension needs and pi's own
    extension points can't give it.

  It has no database and no channel of its own, keeps its state in files, and never names a provider.
- An eld extension is a package of its own in `packages/` (`packages/bluebubbles`). It imports the core's extension
  API; the core imports no extension, and `eld.json` decides which extensions load. Provider code (BlueBubbles' wire
  format, its webhook, its client) lives only in its extension. What an extension gives an agent (a tool to reply) is
  a pi extension it ships, which eld loads into the sessions the extension serves.
- Extensions are independent of one another and model their provider's capability, not one person's workflow. A
  provider package never imports or assumes another extension (no cross-package link stores or ontology references in
  its code, config, or skill), exposes general allowlist-scoped primitives (`calendars`, `lists`) with neutral safety
  defaults ("don't mutate unless asked or standing rules allow it"), and leaves opinionated workflows (such as
  focus-block time-blocking or using a Reminders list as today's materialized workbench) to the person's local skills,
  jobs, and calibration notes — suggested as opt-in patterns in onboarding or `proactive.md`, never baked into the
  package.
- Keep three behavioral layers strictly separated, with no extra storage layer:
  - **Runtime (core + packages, read-only):** what happened, how to investigate it, evidence requirements, and quiet
    safe defaults. Never encode personal policy (such as how to follow up on unaccepted focus blocks) in shipped signal
    guides.
  - **Local skills (`~/.eld/skills/<name>/SKILL.md`):** how this person wants work performed across entry points
    (signals, briefs, chats), recurring procedures, and standing permissions — updated only with authorization.
  - **Calibration (`~/.eld/calibration/`):** learned judgment about what deserves an interruption and when.
    Local skills and calibration explicitly override shipped behavioral defaults, never safety or permission boundaries.

Nothing personal lives in the repo: a person's config, jobs, skills, memory, allowlist and keys live in their account.

eld runs agents as whoever it runs as, and never assumes it has an account to itself: everything the core does works
when it runs in the person's own account. Running it in a dedicated account is a deployment choice for isolation, and
the docs say how. Never widen
what it can reach to make a feature work, and say so when a feature needs more.

Message content (a prompt, what a person texts, an agent's reply, a tool's output) never goes in a log line, a span
annotation, or an error message we keep. It lives only in pi's session files.

## Commits

Conventional commits, scoped by package (`feat(eld): …`, `fix(bluebubbles): …`, `chore(lint): …`). The subject says
what the change does, in the imperative, lowercase. A commit message is that one line: no body.

## Reference source (`reference/`)

`bun install` clones read-only upstream source into the gitignored `reference/` (`scripts/sync-reference.ts`, pinned
by `scripts/reference.json`): Effect at the catalog's version, and pi. Read them as the source of truth for APIs and
idioms, not web docs or memory. `bun run reference:sync` re-syncs and fails loudly. Nothing builds against them, and
nothing in them is edited.
