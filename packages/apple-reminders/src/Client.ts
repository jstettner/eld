import { Context, type Duration, Effect, FileSystem, Layer, Match, Option, Schema } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import type { File } from "eld/Paths"
import { ExitCode } from "eld/Process"
import * as Errors from "./Errors.ts"
import * as Helper from "./Helper.ts"
import * as Wire from "./Wire.ts"

type Subcommand = "authorize" | "lists" | "list" | "add" | "update" | "complete" | "remove"

const spawnFailed = (cause: unknown) => Errors.fail(new Errors.HelperFailed({ step: "spawn", cause }))

const noId = () => Option.none<Wire.ReminderId>()

const byId = (value: { readonly id: Wire.ReminderId }) => Option.some(value.id)

const decode = <A, I>(schema: Schema.Codec<A, I>) => {
  const parse = Schema.decodeEffect(Schema.fromJsonString(schema))

  return (stdout: string) =>
    parse(stdout).pipe(Effect.mapError(() => Errors.fail(new Errors.HelperFailed({ step: "output" }))))
}

const decodeFailure = Schema.decodeUnknownOption(Schema.fromJsonString(Wire.HelperFailure))

const parseFailure = (stderr: string): Option.Option<Wire.HelperFailure> => {
  const trimmed = stderr.trim()

  return Option.orElse(decodeFailure(trimmed), () =>
    Option.flatMap(
      Option.fromNullishOr(trimmed.split(/\r?\n/).findLast((line) => line.trim() !== "")),
      (line) => decodeFailure(line.trim())
    ))
}

const reasonForFailure = (
  stderr: string,
  exitCode: ExitCode,
  list: Option.Option<Wire.ListName>,
  id: Option.Option<Wire.ReminderId>
): Errors.Reason => {
  const exited = () => new Errors.HelperFailed({ step: "run", exitCode })

  return Option.match(parseFailure(stderr), {
    onNone: exited,
    onSome: (failure) =>
      Match.value(failure.code).pipe(
        Match.when("permission_denied", () => new Errors.PermissionDenied({})),
        Match.when("list_not_found", () =>
          Option.match(list, { onNone: exited, onSome: (name) => new Errors.ListNotFound({ list: name }) })),
        Match.when("reminder_not_found", () =>
          Option.match(id, {
            onNone: exited,
            onSome: (reminderId) =>
              new Errors.ReminderNotFound({ id: reminderId })
          })),
        Match.when(
          "invalid_input",
          () => new Errors.InvalidInput({ detail: Errors.Detail.make(failure.detail ?? "invalid input") })
        ),
        Match.when("eventkit_error", exited),
        Match.exhaustive
      )
  })
}

const bundleFailure = (
  stdout: string,
  stderr: string,
  openExitCode: ExitCode,
  list: Option.Option<Wire.ListName>,
  id: Option.Option<Wire.ReminderId>
): Option.Option<Errors.Reason> =>
  stdout.trim() !== ""
    ? Option.none()
    : Option.some(reasonForFailure(stderr, openExitCode === 0 ? ExitCode.make(1) : openExitCode, list, id))

const OPEN_PROGRAM = "/usr/bin/open"

const bundleArgs = (
  helper: File,
  stdoutFile: string,
  stderrFile: string,
  args: ReadonlyArray<string>
): ReadonlyArray<string> => [
  "-g",
  "-n",
  "-W",
  "--stdout",
  stdoutFile,
  "--stderr",
  stderrFile,
  helper,
  "--args",
  ...args
]

export class Client extends Context.Service<Client, {
  readonly authorize: Effect.Effect<Wire.Authorization, Errors.AppleRemindersError>
  readonly lists: Effect.Effect<Wire.Lists, Errors.AppleRemindersError>
  readonly list: (query: Wire.ListQuery) => Effect.Effect<Wire.Listing, Errors.AppleRemindersError>
  readonly add: (reminder: Wire.NewReminder) => Effect.Effect<Wire.Reminder, Errors.AppleRemindersError>
  readonly update: (patch: Wire.ReminderPatch) => Effect.Effect<Wire.Reminder, Errors.AppleRemindersError>
  readonly complete: (change: Wire.CompletionChange) => Effect.Effect<Wire.Reminder, Errors.AppleRemindersError>
  readonly remove: (target: Wire.ReminderTarget) => Effect.Effect<Wire.Removed, Errors.AppleRemindersError>
}>()("AppleRemindersClient") {}

export class Authorizer extends Context.Service<Authorizer, {
  readonly authorize: Effect.Effect<Wire.Authorization, Errors.AppleRemindersError>
}>()("AppleRemindersAuthorizer") {}

export const make = (
  helper: File
): Layer.Layer<Client, never, ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem> =>
  Layer.effect(
    Client,
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const env = yield* Effect.context<ChildProcessSpawner.ChildProcessSpawner>()

      const makeScopedFile = (prefix: string, suffix: Option.Option<string> = Option.none()) =>
        fs.makeTempFileScoped(
          Option.match(suffix, { onNone: () => ({ prefix }), onSome: (value) => ({ prefix, suffix: value }) })
        ).pipe(
          Effect.tap((file) => fs.chmod(file, 0o600)),
          Effect.mapError(spawnFailed)
        )

      const runRaw = Effect.fn("Client.run")(
        function*(
          subcommand: Subcommand,
          input: Option.Option<string>,
          timeout: Duration.Input,
          list: Option.Option<Wire.ListName>,
          id: Option.Option<Wire.ReminderId>
        ) {
          const exists = yield* fs.exists(helper).pipe(Effect.mapError(spawnFailed))

          if (!exists) return yield* Errors.fail(new Errors.NotBuilt({ helper }))

          const args: ReadonlyArray<string> = yield* Option.match(input, {
            onNone: () => Effect.succeed([subcommand]),
            onSome: (json) =>
              Effect.gen(function*() {
                const file = yield* makeScopedFile("eld-reminders-", Option.some(".json"))

                yield* fs.writeFileString(file, json, { mode: 0o600 }).pipe(Effect.mapError(spawnFailed))

                return [subcommand, "--input-path", file]
              })
          })

          if (Helper.isAppBundle(helper)) {
            const stdoutFile = yield* makeScopedFile("eld-reminders-out-")
            const stderrFile = yield* makeScopedFile("eld-reminders-err-")

            const { exitCode } = yield* Helper.exec(
              OPEN_PROGRAM,
              bundleArgs(helper, stdoutFile, stderrFile, args),
              timeout
            ).pipe(Effect.provide(env))

            const stdout = yield* fs.readFileString(stdoutFile).pipe(Effect.mapError(spawnFailed))
            const stderr = yield* fs.readFileString(stderrFile).pipe(Effect.mapError(spawnFailed))
            const failure = bundleFailure(stdout, stderr, exitCode, list, id)

            if (Option.isSome(failure)) return yield* Errors.fail(failure.value)

            return stdout
          }

          const { stdout, stderr, exitCode } = yield* Helper.exec(helper, args, timeout).pipe(Effect.provide(env))

          if (exitCode !== 0) return yield* Errors.fail(reasonForFailure(stderr, exitCode, list, id))

          return stdout
        },
        Effect.scoped
      )

      const call = <InA extends { readonly list: Wire.ListName }, InI, OutA, OutI>(
        subcommand: Subcommand,
        inputSchema: Schema.Codec<InA, InI>,
        outputSchema: Schema.Codec<OutA, OutI>,
        idOf: (value: InA) => Option.Option<Wire.ReminderId>
      ) => {
        const encode = Schema.encodeEffect(Schema.fromJsonString(inputSchema))
        const parse = decode(outputSchema)

        return Effect.fn(`Client.${subcommand}`)(function*(value: InA) {
          const json = yield* encode(value).pipe(Effect.orDie)

          const stdout = yield* runRaw(
            subcommand,
            Option.some(json),
            "30 seconds",
            Option.some(value.list),
            idOf(value)
          )

          return yield* parse(stdout)
        })
      }

      return Client.of({
        authorize: Effect.flatMap(
          runRaw("authorize", Option.none(), "90 seconds", Option.none(), Option.none()),
          decode(Wire.Authorization)
        ),
        lists: Effect.flatMap(
          runRaw("lists", Option.none(), "30 seconds", Option.none(), Option.none()),
          decode(Wire.Lists)
        ),
        list: call("list", Wire.ListQuery, Wire.Listing, noId),
        add: call("add", Wire.NewReminder, Wire.Reminder, noId),
        update: call("update", Wire.ReminderPatch, Wire.Reminder, byId),
        complete: call("complete", Wire.CompletionChange, Wire.Reminder, byId),
        remove: call("remove", Wire.ReminderTarget, Wire.Removed, byId)
      })
    })
  )

export const authorizer = (
  helper: File
): Layer.Layer<Authorizer, never, ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem> =>
  Layer.effect(Authorizer, Effect.map(Client, (client) => Authorizer.of({ authorize: client.authorize }))).pipe(
    Layer.provide(make(helper))
  )
