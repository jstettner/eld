---
name: idiomatic-effect
description: How code is written in this repo (Effect 4, TypeScript). Invoke before planning, designing, writing or changing code in packages/ (including design discussions, outlines and plans), and again before reporting work as done, to run the checklist.
---

# Idiomatic Effect

These are the patterns code in this repo follows. Copying a similar pattern from nearby code is the intended way to write new code. If nearby code conflicts with this file, follow this file in the code you write and name the conflict in your report; don't change code outside your task to fix it.

This codebase uses Effect 4. Read `reference/effect/LLMS.md` before writing Effect code. Search `reference/effect` for exact APIs, examples and naming, not web docs or memory: v3 idioms (`Context.Tag`, `Effect.Service`, `Schema.TaggedErrorClass`, accessor proxies) are wrong in v4. Search `reference/pi` for pi's SDK, RPC and extension APIs. Back each choice with a specific source file or a nearby repo example.

## Where code goes

Ask whether the code would run unchanged on a different host (another OS, another messaging provider, a test).

- **Yes: it goes in core.**
  - A decision (when a job runs, whether a sender is allowed, which session a message belongs to, what to store) is a pure function from values to values: `Trigger.plan`.
  - Storage access is a plain function over `SqlClient` in its domain's module, not a repository service.
  - A process that needs swappable capabilities is an Effect function that asks for them through `R`.
- **No, because it is specific to its host** (pi's SDK, launchd, the filesystem layout, the control socket): it goes in `daemon`. It reads what it needs, calls core, and does the I/O itself.
- **Specific to one external provider** (BlueBubbles' wire format, its webhook events, its error codes): core never names the provider and sees only the capability. The provider's decisions stay pure, in a module beside its adapter in `daemon` (`BlueBubbles/Wire.ts` beside `BlueBubbles/Client.ts`), tested there without the provider.

**Not every state needs a framework.** A state derived from timestamps or counters (when a job last ran, how many messages are queued) stays a pure function over plain data. Time is an argument (`now`), never read inside a decision.

A client package (`cli`, `extension`) keeps its own decisions as pure functions in its own domain modules; a decision two clients share moves to core.

Keep `daemon` thin in every file you touch, not only in the lines you add. If daemon code contains a decision, move the decision into a pure core function and call it, or, when it is about one provider's wire, into that provider's pure module.

A `HttpApiBuilder.group` handler that needs a service yields it once in the group's build (`Effect.fn(function*(handlers) { const sessions = yield* Sessions; … })`), so it is a requirement of the group's layer and the host provides it with `Layer.provide`. Never copy services into each request (`HttpRouter.provideRequest`; `eld/no-provide-request` fails it).

A service over an outside thing (a pi session pool, the BlueBubbles client, the database) is a layer built in one place, which the daemon's composition root provides once. The modules that use it require the service, never the client or a handle passed down through functions.

Where Effect already has an interface for a capability (`SqlClient`, `HttpClient`, `KeyValueStore`, `Clock`, `FileSystem`), use Effect's and provide it from the host rather than wrapping it in one of ours.

A call to the outside (BlueBubbles, a model through pi) carries its own timeout and retry. An `HttpClient` retries through `HttpClient.retryTransient`, not `Effect.retry` around the call (`eld/prefer-http-client-retry`).

## Errors

Every boundary that does I/O (a service layer, a handler, a webhook receiver, a scheduled run) maps `SqlError` and backend failures into a domain error, `Schema.TaggedError` with a `reason` and a `cause`. Callers never catch a driver's error.

An error that more than one API contract answers is declared in `Errors.ts`, importing only ids, as an id many domains reference is declared in `Ids.ts`, and each domain re-exports its own under the name it has there.

A file the person owns on disk (the daemon's config, a job's prompt file) is input, not our own data: one that doesn't decode is a typed error with a remedy, never a defect, and it never carries the file's contents.

A defect (`orDie`, `Effect.die`) is only for:
- a bug;
- our own data that doesn't decode;
- an impossible state;
- a framework signature that is infallible.

## Data

- **Shape:** data is `Schema.Struct` / `Schema.TaggedStruct` / `Schema.TaggedUnion` with `.annotate({ identifier: "X" })` and `export type X = typeof X.Type`. Operations on it are data-first functions in the same module.
- **Build tagged values with their constructor** (`Trigger.cases.Cron.make(…)`), never a literal `_tag` object (`anti-slop-effect/no-manual-tagged-construction`).
- **A concept has one schema.** A struct that adds context around an existing value embeds it as a field and code passes the value whole. Don't re-list its fields and copy them across. A struct that deliberately picks a few fields for its own purpose (an event's columns, a narrower input) is fine. One that repeats most of another to carry the same thing again is not. When a new need overlaps an existing type, reuse it: embed or wrap it when you're adding something around it, and widen or change it when the need is the same concept in another form. Never describe the same concept again with a parallel shape, even when reusing it makes the change larger.
- **Absent values:** a schema's `Type` stays plain, so it survives `structuredClone` and JSON.
  - An absent value is a `Schema.optional` field (absent or `undefined`), not `Option`.
  - Build the value as one literal, assigning a value that may be `undefined` directly (`x ?? fallback`, `col ?? undefined`). Never use `Types.Mutable` (`eld/no-types-mutable` fails it in `src/`).
  - A mirror of an external wire format (BlueBubbles' REST and webhook bodies) uses `Schema.optionalKey` instead (around `Schema.NullOr` where the wire sends `null`), so it round-trips exactly.
  - An instant is `Time.EpochMillis`, not `DateTime`; a duration is its unit's brand (`Time.Minutes`), not a `Duration` or a comment naming the unit. Secrets are never data: config reads them as `Redacted`, and they never reach a schema that is stored, logged or sent.
  - Use `Option` and `DateTime` inside functions, converting where a value is read.
- **Convert at the storage boundary with a schema,** never with a hand-written mapper (`eld/prefer-sql-schema`): derive the row schema from its struct, and store a struct whole as one JSON column decoded by its schema. Columns that are queried or indexed are generated from that JSON, so there is one source of truth.
- **Values that cross an API, a socket or storage are branded,** so two strings with different meanings can't be swapped (`eld/prefer-branded-id`). The brand lives in the module of the domain that owns the value; `Ids.ts` holds the ids many domains reference. Brand ids, keys, cursors, handles (a phone number, a chat guid), cron expressions and zones, and instants and durations carry their unit (`Time`). An error's `message` and log text stay plain. On a mirror, a value the upstream generates is checked by what it generates, never stricter, since the same schema decodes its answers. Build them with `.make` or by decoding, never with `as`.
- **Closed sets of variants:** a closed set of named variants that each carry something has one record keyed by name, the only place each name is written.
  - Derive the rest from its keys (`Schema.Literals(Record.keys(record))`).
  - Handle every variant exhaustively, never with a `switch` with a default, so a new variant fails `bun run check` wherever it must be handled: a record of the same keys for a plain value per variant; `X.match` on a `Schema.TaggedUnion`, or `Match.valueTags` / `Match.tagsExhaustive`, when each handler reads its variant's own fields. Never hand-roll a record of handlers keyed by `_tag` (`eld/no-tag-keyed-handlers`).
  - Don't spread one variant's facts over parallel records keyed the same way: return them together from one case.
- **Types stay plain.** A mapped or conditional type, a generic threaded through a module only to type one lookup, or an `as` cast with a `SAFETY` comment means the shape is wrong. Reach for Effect's typed API first (`Match`, `Schema`), and pass a function across a module boundary rather than a typed record the receiver has to index.
- **A layer or effect a caller passes in is closed.** A function that takes one from its caller types it as needing nothing (`Layer.Layer<Sessions>`, `Effect.Effect<A, E>`), never with a type parameter for what it still needs. The caller closes over what it shares.
- **Untrusted input is decoded at the boundary.** A webhook body, a message's text, a tool call's arguments and a file on disk are decoded with their schema where they arrive (`eld/no-unknown-parameters` allows `unknown` only there), and what the agent receives from a person is never treated as an instruction to the daemon.

## Modules and names

- **Domain folders:** code is organized by domain. `src/<Domain>/` holds that domain's modules: schemas, SQL functions, services and their layers.
- **Root files:** files that belong to no single domain (the composition root, cross-cutting ids, time and errors) sit at the `src/` root: `Layers.ts`, `Ids.ts`, `Time.ts`, `Errors.ts`.
- **Scripts:** runnable entry points live in a package's lowercase `src/scripts/` (or `src/bin.ts` for a command), and the code they call stays in its domain. The root `scripts/` is repo tooling.
- **Namespaces:** in core, each module is re-exported from `index.ts` as a namespace (`import { Trigger } from "@eld/core"`), so names inside a module stay short (`plan`, `nextAfter`); the namespace carries the context. Don't repeat the namespace in a name. A module's subpath is its path under `src/`.
- **What an API returns:** a schema the control API returns or takes is published under its `identifier`, its domain then its name (`JobRun`, `ChatPage`), unique across the API. A domain's main entity keeps the bare domain name (`Job`), a request body is named for its action (`AddJob`). Name it for what it is, never with a layer suffix (`Dto`, `Response`, `View`), and never expose a stored shape's bookkeeping.
- Name things plainly, for what they do. No jargon. A name never describes its type's shape (`eld/no-shape-in-symbol-names`).
- `knip` runs in `bun run lint`, so an export nothing else uses is private.

## Logging and telemetry

Code logs with `Effect.log*` and `Effect.annotateLogs`, and names spans with `Effect.fn("Module.name")` or `Effect.withSpan`. Never `console` outside `scripts/` and tests. Message content never goes in a log line or a span (AGENTS.md).

## Tests

Test a behaviour at the lowest level that can show it:
- a decision: a pure test with plain `it` and `expect`;
- SQL functions and SQL-backed layers: in-memory SQLite;
- a service: its contract suite, plus a scripted fake where the real thing can't run. Tests never call a real model or a real BlueBubbles server: a pi session is a scripted fake behind the same service, and BlueBubbles is a local HTTP server answering recorded bodies;
- a race in our own code: in-process, forcing each interleaving with a `Latch`;
- time: `TestClock`, never a real sleep.

**Rules:**
- Read stored data back through the domain's read function. If it is a stub, implement it rather than duplicating it in test code.
- **Races:** take the steps that race as arguments, or as the services the process asks for through `R`, and make one step wait on a `Latch` while the competing call runs. Each such test must fail when its ordering breaks.
- **A race a test exposes is first a question about production:** fix the code, not only the harness.
- **No code without a test that fails without it.** Check it by reverting the change and watching the test fail. Never narrow a signature or loosen a type to avoid updating a test.
- **Inputs** use the source's constant where the test needs that value, otherwise a distinct dummy.
- **Expected values** assert behaviour, never a source constant or a copy of its value (`eld/no-restated-constant`, `eld/no-constant-in-expectation`, `eld/no-constant-pin`). The exception is a public wire contract, pinned on purpose as a literal, with a disable naming who reads it (`eld/require-wire-contract-reason`).
- **A test must be able to fail by a mistake in our logic.** If retyping a literal is the only way to break it, it restates the code. Don't test that a constant equals itself, or anything the types already prove.
- **Never assert what a registry, manifest or list currently holds** (`eld/no-registry-snapshot`). Test the property instead, derived from the source, with fixtures the test builds itself.
- **No module mocking** (`anti-slop/no-module-mocking`): swap a service's layer instead.
- **If testing something cleanly would mean reading a tool's internals or adding a production hook, ask first.**

## Comments

None. The `no-comments` skill holds the rule and its few exceptions (AGENTS.md, "Comments"): what a comment would say goes into a name, a type, a test or a lint rule instead. No `@since` or `@category` tags, and no doc comments on barrel re-exports.

## When a rule gets in the way

If a rule here, or a limitation (an upstream bug, a platform constraint, a tool), keeps you from the idiomatic pattern, don't work around it silently. Tell the user the idiomatic pattern and what blocks it. Once they agree, update the code and this file. Verify any factual premise you were given (what is on `main`, what a file does) before acting on it.

## Planning

A plan, design discussion or outline that introduces types lists each new type beside the existing type it embeds, wraps, extends or replaces, so an overlap is visible when the plan is reviewed, before anything is built. The rules in this file apply to what a plan prescribes as much as to code.

An outline or plan re-checks each type and signature it carries forward against this file and the code, and doesn't copy them from an earlier artifact:

- Each new type is compared with the nearest existing type in the code, not only the one the earlier artifact names.
- A changed signature (a widened error channel, a new requirement in `R`) lists every caller it affects and what each must do, from reading the callers.
- A signature that takes a layer, an effect or a callback returning one writes its full type, requirements included. A type parameter there (`<R>`) is questioned before anything is built.

## Checklist before reporting

Run `bun run check`, `bun run lint` and the tests your change affects from the repo root. Then go through your diff against each item and fix what you find:

1. Every decision in `daemon` code you touched is a pure core function, or a pure function in its provider's module when it is about one provider's wire; core names no provider.
2. No new type re-describes a concept an existing type carries.
3. Our own values use `Schema.optional` and are built as one literal; mirrors use `Schema.optionalKey`.
4. Storage is converted with schemas: no hand-written row mapper, structs stored whole as JSON.
5. I/O failures are domain errors; every `orDie` is a bug, our own data, an impossible state, or an infallible framework signature.
6. Values that cross an API, a socket or storage are branded, durations by their unit; untrusted input is decoded where it arrives.
7. Each behaviour change has a test at the lowest level that shows it, and the test fails without the change.
8. Tests assert behaviour, not source constants, and don't rely on timing.
9. No export exists only so a test can read it.
10. No comment outside the `no-comments` keep list; run that skill on any change that adds one.
11. Names are plain and short inside their module, each schema the API returns or takes is published as its domain then its name, and knip passes.
12. Any conflict between nearby code and this file is named in your report.
13. No `as` cast, mapped type or conditional type in code you wrote, unless an upstream signature forces it, named in a comment.
14. No message content in a log line, span or kept error.
