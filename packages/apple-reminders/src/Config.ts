import { Effect, Option, Result, Schema } from "effect"
import { Extension, Time } from "eld"
import { File } from "eld/Paths"
import * as Errors from "./Errors.ts"
import * as Wire from "./Wire.ts"

export const NAME = Extension.Name.make("apple-reminders")

export const Config = Schema.Struct({
  lists: Schema.NonEmptyArray(Wire.ListName),
  pollEvery: Time.Minutes.pipe(Schema.withDecodingDefaultKey(Effect.succeed(Time.Minutes.make(2)))),
  debounce: Time.Minutes.pipe(Schema.withDecodingDefaultKey(Effect.succeed(Time.Minutes.make(3)))),
  helper: Schema.optional(File)
}).annotate({ identifier: "AppleRemindersConfig" })

export type Config = typeof Config.Type

export const allows = (config: Config, list: Wire.ListName): boolean => config.lists.includes(list)

export const selectLists = (
  config: Config,
  requested: Option.Option<Wire.ListName>
): Result.Result<ReadonlyArray<Wire.ListName>, Errors.AppleRemindersError> =>
  Option.match(requested, {
    onNone: () => Result.succeed(config.lists),
    onSome: (list) =>
      allows(config, list)
        ? Result.succeed([list])
        : Result.fail(Errors.fail(new Errors.ListNotAllowed({ list })))
  })

export const read = Effect.fn("Config.read")(function*() {
  return yield* Effect.fromOption(yield* Extension.config(NAME, Config)).pipe(
    Effect.mapError(() => Errors.fail(new Errors.NotConfigured({})))
  )
})
