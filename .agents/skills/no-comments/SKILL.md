---
name: no-comments
description: "Spawn Comment Sicko, fix accepted findings, and offer encodings for claimed constraints. Invoke when the user asks to strip comments, or before reporting a change that adds comments."
---

# No comments

Spawn Comment Sicko. Act on accepted findings.

Defer to Comment Sicko's fresh perspective.

## Scope

Use the caller's files or diff. Otherwise use the current diff against `main`, including the working tree; with no commits yet, every tracked and untracked file. Never vendored code: `tools/oxlint/anti-slop/**`, `reference/**`, `node_modules/**`, `bun.lock`, and this skill's own files.

## Steps

1. Spawn Comment Sicko with the `subagent` CLI (the **subagent** skill): `subagent spawn --name comment-sicko --file .agents/skills/no-comments/comment-sicko.md --prompt "<the scope, as paths or a diff command>"`. Give it the default tools: it edits comments. Do not restate its rules. `subagent wait` for its report, then `subagent stop` it.
2. Inspect its report and diff (`git diff`). Reject application-code edits, scope escapes, exception-protected deletions, misstated `MUST KILL` reasons, and flags that treat kept intentional code as guilty. Reshape flags on our-code surprises stay actionable. Do not restore those comments. A keep survives only with proof it is about something we cannot change. Audit missed scoped lint and TypeScript suppressions. Correctness or safety suppressions stay actionable `MUST KILL`s. Restore deletions only with exact exceptions and scoped proof. Before accepting thin `IMPORTANT` or `do not remove` kills or keeps, trace their symbol through the code and its history (`git log -S`, `git blame`). If a kill is ambiguous, do not restore. If a keep is refuted or still ambiguous, delete it. Revert and rerun one rejected report with the failure named. Reject a second, report it open, and fail `/no-comments`.
3. Fix trivial accepted flags directly by deleting a dead path, dropping a parameter, or using the real API. If any fix needs a shape, sketch it once for the accepted set and surrounding code, per the Planning section of the **idiomatic-effect** skill. Stop at the sketch. Step 4 implements.
4. Implement the smallest root-cause fix in scope. Remove every named workaround. If the root cause is out of scope, land the smallest in-scope fix and report the rest open. Never widen the fence or fix instances outside it. Never bolt on symptom guards.
5. Constraint comments say `do not remove`, `do not change wording`, or `talk to X before changing`. Leave keeps about things we cannot change. Offer the cheapest in-scope type, runtime, test, or lint rule (`tools/oxlint/eld`). Wait for interactive approval. Unattended runs require caller pre-approval. If approved, encode then delete. Otherwise delete, report the constraint open, and sketch out-of-scope work.
6. Run `bun run check`, `bun run lint` and the affected tests. Report the deletion count, restored comments, reruns, sketch, fixes, encoding offers, encodings, unenforced constraints, and other open work.
