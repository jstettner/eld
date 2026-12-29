# Maintenance

## Retrieval through links

Filesystem first:

1. `rg` the vault by title, alias, content, and category or collection terms (`topics/`, `tags/`) when an entity name alone misses.
2. `read` the smallest set of matching notes.
3. Follow plausible leads through outgoing `[[wikilinks]]` and backlinks (`rg -F "[[Note Title]]"`), wherever a lead could change identity, current state, contradictions, or the conclusion.
4. Use judgment, not a hop count. Tag notes and collection hubs are discovery surfaces: when an entity search misses a class of item (a show, restaurant, book, or recurring tracker), check matching `topics/` hubs and `tags/` notes and their backlinks before concluding nothing tracks it, without enumerating unrelated notes just because they share a tag. Stop when the remaining branches are unlikely to matter.
5. Synthesize once you have enough context, and say what you couldn't resolve.

- For current work, start in `tasks/`. Search `archive/tasks/` for history, completion, provenance, or outcome questions.
- Backlinks are real edges: don't duplicate every relationship with reciprocal links. Link both ways only when each direction carries useful prose.
- Graph closure isn't evidence closure. For current state, completion, identity, or provenance, follow material source references through whatever tools you have, and mark a branch unverified when you can't reach its source.

## Writing in detail

- **Promotion is a judgment.** Create or enrich a note when the subject matters in the user's work or life and its context will help future retrieval or decisions. Existing relationships, active commitments, and recurrence count for it; a one-off vendor, a newsletter publisher, or a name a source merely mentions doesn't. A company note needs a relationship, not a mention. Each write includes a promotion pass over the entities it names.
- **Filenames are titles.** Rename only with the user's confirmation, and fix inbound links (`rg -F "[[Old Title]]"`) in the same pass.
- **Tags are browsing groups.** Ask whether the user would expect to find this note when browsing that tag. Apply broad and narrow tags when each is a useful way in (`[[taxes]]` and `[[finances]]`). Tags aren't inherited. Reuse existing tags; create a new one for a real browsing need even with one member; avoid synonyms and folder duplicates. Link entities in the body rather than tagging them.
- **Drive-by maintenance.** When you read a note and see a clear missing tag or link, stale summary prose, a broken link, or an inconsistent task state, fix it in the same turn, including nearby notes you inspected and dead or duplicate tag stubs. Only high-confidence fixes, and never a detour from the user's request.
- **Identity.** Exact title or alias matches can be used directly. Resolve shorthand from converging context (activity, timing, host, available candidates). A surname alone, or competing candidates, stays ambiguous: show a short ranked list and ask before merging or writing. Unattended runs leave fuzzy matches unresolved and raise the question. Don't keep a likely nickname or typo as a new identity: compare it with known people and ask in the same turn. When evidence resolves a misspelling or placeholder, reconcile the whole cluster: one canonical note, the old spelling as an alias, links fixed, duplicate tasks consolidated.
- **Thresholds.** Save stable facts and relationships, decisions and commitments, preferences that should shape behavior, corrections, and material state changes. Skip greetings, transient logistics, speculation, routine notifications, raw bodies, and always secrets and credentials. When unsure, don't write, or ask.
- **Automated notices aren't history.** Alerts, receipts, usage reports, and digests never become Log bullets. When one changes something the user would act on (a price change, customer impact, a threshold bearing on a decision), update the current prose or table row in place.

## Concept versus instance

Before writing, ask what the evidence tells you about, not just what it mentions.

- Instance-specific observations, outcomes, and judgments go on the concrete subject's note, linking the concept they use.
- Reusable definitions, methods, and explicitly adopted changes go on the concept note. A suggestion made during one application isn't a change to the framework.
- Counterfactual check: if the specific person or occasion changed, would the claim still describe the framework? If not, it belongs to the subject.
- Example: a candidate's interview answers belong on their person note, linked to the interview topic. The reusable question set belongs on the interview topic, and so does an explicit decision to revise it.

## The real-world subject before the source record

Identify the activity, commitment, or subject that makes the evidence meaningful, and search beyond the record's title: its dates, place, participants, and purpose. Connect records when the evidence converges; a shared date or city alone, or the nearest candidate, isn't enough. Give supporting logistics a home under the activity they serve instead of a note per email or booking. When you find a well-supported missing link or capture destination, repair it rather than just reporting it.

## Pitfalls

- **Duplicates:** always search before creating; aliases let one note carry many names.
- **Over-capture:** the vault is context, not an archive.
- **Invented provenance:** a plausible nearby id is still false; omit it rather than guess.
- **Retiring a note:** before an authorized deletion, fold any durable fact or important history whose only home would disappear into the best surviving note, at its real chronological position with its dates and sources. Repair inbound links, verify, then delete. Don't log the deletion itself.
- **Rewriting history:** Log claims are append-only. Correct with a new bullet.
- **Orphan tags:** a `[[tag]]` without a `tags/` stub breaks backlink traversal.
- **Tag sprawl:** near-synonym tags fragment a domain; reuse or consolidate.
- **Machine-format creep:** no ids, no per-fact files, no frontmatter beyond `created` and `aliases`. If a workflow seems to need typed queries, redesign it around `rg` and reading notes.

## Improving this skill

This skill ships with eld, so you don't edit it. When repeated real friction or the user's direct feedback shows a convention could be better (a naming pattern that greps well, a tag that should graduate to an index), propose the smallest general rule to the user. Restructuring existing notes to match a convention is a normal edit: do it in the same pass when the set is small, or propose it when it would touch many notes.
