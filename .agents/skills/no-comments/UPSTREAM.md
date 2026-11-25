# Vendored no-comments

Source: [pstack](https://github.com/cursor/plugins/tree/main/pstack) by Lauren Tan, commit
`b1fbf4b60ac6813b4583ccc356850dafcf492665`.

Copied files:

- `pstack/skills/no-comments/SKILL.md` → `SKILL.md`
- `pstack/agents/comment-sicko.md` → `comment-sicko.md`
- `pstack/LICENSE`, retained verbatim.

MIT-licensed. Keep `LICENSE` with every redistributed copy.

## Local adaptations

- Cursor's `Task` subagent becomes pi's `subagent` CLI; `comment-sicko.md` is its prompt, not an agent definition.
- pstack's `poteto-mode`, `architect`, `why` and `principle-*` skills don't exist here: `/why` becomes tracing the symbol
  through the code and `git log -S`/`git blame`, `/architect` becomes the `idiomatic-effect` skill's Planning section.
- The scope's default base is `main`, or every tracked and untracked file when the repo has no commits yet.
- Vendored code (`tools/oxlint/anti-slop`, `reference/`) is never in scope.
- `comment-sicko.md`'s keep list adds the repo's own lint suppressions that `eld/require-wire-contract-reason` governs.
