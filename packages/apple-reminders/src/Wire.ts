import { Schema } from "effect"

export const ReminderId = Schema.NonEmptyString.pipe(Schema.brand("AppleReminderId"))

export type ReminderId = typeof ReminderId.Type

export const ListName = Schema.NonEmptyString.pipe(Schema.brand("AppleRemindersListName"))

export type ListName = typeof ListName.Type

export const Title = Schema.NonEmptyString.pipe(Schema.brand("AppleReminderTitle"))

export type Title = typeof Title.Type

export const Notes = Schema.String.pipe(Schema.brand("AppleReminderNotes"))

export type Notes = typeof Notes.Type

export const Url = Schema.String.pipe(Schema.brand("AppleReminderUrl"))

export type Url = typeof Url.Type

export const Due = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2}))?$/)
).pipe(Schema.brand("AppleReminderDue"))

export type Due = typeof Due.Type

const Timestamp = Schema.String.pipe(Schema.brand("AppleReminderTimestamp"))

export const Priority = Schema.Literals(["none", "low", "medium", "high"])

export type Priority = typeof Priority.Type

export const Completed = Schema.Boolean.pipe(Schema.brand("AppleReminderCompleted"))

export type Completed = typeof Completed.Type

export const IncludeCompleted = Schema.Boolean.pipe(Schema.brand("AppleRemindersIncludeCompleted"))

export type IncludeCompleted = typeof IncludeCompleted.Type

export const Granted = Schema.Boolean.pipe(Schema.brand("AppleRemindersGranted"))

export type Granted = typeof Granted.Type

const AuthorizationStatus = Schema.Literals(["notDetermined", "restricted", "denied", "fullAccess", "writeOnly"])

export const Reminder = Schema.Struct({
  id: ReminderId,
  list: ListName,
  title: Title,
  notes: Schema.optionalKey(Schema.NullOr(Notes)),
  url: Schema.optionalKey(Schema.NullOr(Url)),
  due: Schema.optionalKey(Schema.NullOr(Due)),
  priority: Priority,
  completed: Completed,
  completedAt: Schema.optionalKey(Schema.NullOr(Timestamp)),
  modifiedAt: Schema.optionalKey(Schema.NullOr(Timestamp))
}).annotate({ identifier: "AppleReminder" })

export type Reminder = typeof Reminder.Type

export const Listing = Schema.Struct({
  list: ListName,
  reminders: Schema.Array(Reminder)
}).annotate({ identifier: "AppleReminderListing" })

export type Listing = typeof Listing.Type

export const Lists = Schema.Struct({
  lists: Schema.Array(ListName)
}).annotate({ identifier: "AppleReminderLists" })

export type Lists = typeof Lists.Type

export const Authorization = Schema.Struct({
  status: AuthorizationStatus,
  granted: Granted
}).annotate({ identifier: "AppleRemindersAuthorization" })

export type Authorization = typeof Authorization.Type

export const Removed = Schema.Struct({
  id: ReminderId
}).annotate({ identifier: "AppleReminderRemoved" })

export type Removed = typeof Removed.Type

const HelperErrorCode = Schema.Literals([
  "permission_denied",
  "list_not_found",
  "reminder_not_found",
  "invalid_input",
  "eventkit_error"
])

const HelperDetail = Schema.String.pipe(Schema.brand("AppleRemindersHelperDetail"))

export const HelperFailure = Schema.Struct({
  code: HelperErrorCode,
  detail: Schema.optionalKey(HelperDetail)
}).annotate({ identifier: "AppleRemindersHelperFailure" })

export type HelperFailure = typeof HelperFailure.Type

export const ListQuery = Schema.Struct({
  list: ListName,
  includeCompleted: Schema.optional(IncludeCompleted)
}).annotate({ identifier: "AppleRemindersListQuery" })

export type ListQuery = typeof ListQuery.Type

export const NewReminder = Schema.Struct({
  list: ListName,
  title: Title,
  notes: Schema.optional(Notes),
  url: Schema.optional(Url),
  due: Schema.optional(Due),
  priority: Schema.optional(Priority)
}).annotate({ identifier: "AppleRemindersNewReminder" })

export type NewReminder = typeof NewReminder.Type

export const ReminderPatch = Schema.Struct({
  list: ListName,
  id: ReminderId,
  title: Schema.optional(Title),
  notes: Schema.optional(Schema.NullOr(Notes)),
  url: Schema.optional(Schema.NullOr(Url)),
  due: Schema.optional(Schema.NullOr(Due)),
  priority: Schema.optional(Priority)
}).annotate({ identifier: "AppleRemindersReminderPatch" })

export type ReminderPatch = typeof ReminderPatch.Type

export const CompletionChange = Schema.Struct({
  list: ListName,
  id: ReminderId,
  completed: Completed
}).annotate({ identifier: "AppleRemindersCompletionChange" })

export type CompletionChange = typeof CompletionChange.Type

export const ReminderTarget = Schema.Struct({
  list: ListName,
  id: ReminderId
}).annotate({ identifier: "AppleRemindersReminderTarget" })

export type ReminderTarget = typeof ReminderTarget.Type
