import { Schema } from "effect"

export const MessageId = Schema.NonEmptyString.pipe(Schema.brand("GmailMessageId"))

export type MessageId = typeof MessageId.Type

export const ThreadId = Schema.NonEmptyString.pipe(Schema.brand("GmailThreadId"))

export type ThreadId = typeof ThreadId.Type

export const LabelId = Schema.NonEmptyString.pipe(Schema.brand("GmailLabelId"))

export type LabelId = typeof LabelId.Type

export const HistoryId = Schema.String.check(Schema.isPattern(/^\d+$/)).pipe(Schema.brand("GmailHistoryId"))

export type HistoryId = typeof HistoryId.Type

export const PageToken = Schema.NonEmptyString.pipe(Schema.brand("GooglePageToken"))

export type PageToken = typeof PageToken.Type

const HeaderName = Schema.String.pipe(Schema.brand("MailHeaderName"))

const HeaderValue = Schema.String.pipe(Schema.brand("MailHeaderValue"))

export const Header = Schema.Struct({ name: HeaderName, value: HeaderValue }).annotate({ identifier: "GmailHeader" })

export type Header = typeof Header.Type

export const MimeType = Schema.String.pipe(Schema.brand("MimeType"))

export type MimeType = typeof MimeType.Type

export const Encoded = Schema.String.pipe(Schema.brand("Base64UrlData"))

export type Encoded = typeof Encoded.Type

export const Filename = Schema.String.pipe(Schema.brand("MimeFilename"))

export type Filename = typeof Filename.Type

export const PartId = Schema.String.pipe(Schema.brand("GmailPartId"))

export type PartId = typeof PartId.Type

export const AttachmentId = Schema.NonEmptyString.pipe(Schema.brand("GmailAttachmentId"))

export type AttachmentId = typeof AttachmentId.Type

export const ByteSize = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand("ByteSize"))

export type ByteSize = typeof ByteSize.Type

export const PartBody = Schema.Struct({
  attachmentId: Schema.optionalKey(AttachmentId),
  size: Schema.optionalKey(ByteSize),
  data: Schema.optionalKey(Encoded)
}).annotate({ identifier: "GmailPartBody" })

export type PartBody = typeof PartBody.Type

export interface Part {
  readonly partId?: PartId
  readonly mimeType?: MimeType
  readonly filename?: Filename
  readonly headers?: ReadonlyArray<Header>
  readonly body?: PartBody
  readonly parts?: ReadonlyArray<Part>
}

interface PartEncoded {
  readonly partId?: typeof PartId.Encoded
  readonly mimeType?: string
  readonly filename?: string
  readonly headers?: ReadonlyArray<typeof Header.Encoded>
  readonly body?: typeof PartBody.Encoded
  readonly parts?: ReadonlyArray<PartEncoded>
}

export const Part: Schema.Codec<Part, PartEncoded> = Schema.Struct({
  partId: Schema.optionalKey(PartId),
  mimeType: Schema.optionalKey(MimeType),
  filename: Schema.optionalKey(Filename),
  headers: Schema.optionalKey(Schema.Array(Header)),
  body: Schema.optionalKey(PartBody),
  parts: Schema.optionalKey(Schema.Array(Schema.suspend((): Schema.Codec<Part, PartEncoded> => Part)))
}).annotate({ identifier: "GmailPart" })

export const Snippet = Schema.String.pipe(Schema.brand("MailSnippet"))

const InternalDate = Schema.String.check(Schema.isPattern(/^\d+$/)).pipe(Schema.brand("GmailInternalDate"))

export const Message = Schema.Struct({
  id: MessageId,
  threadId: ThreadId,
  labelIds: Schema.optionalKey(Schema.Array(LabelId)),
  snippet: Schema.optionalKey(Snippet),
  internalDate: Schema.optionalKey(InternalDate),
  payload: Schema.optionalKey(Part)
}).annotate({ identifier: "GmailMessage" })

export type Message = typeof Message.Type

const Reference = Schema.Struct({ id: MessageId, threadId: ThreadId })

export const MessageList = Schema.Struct({
  messages: Schema.optionalKey(Schema.Array(Reference)),
  nextPageToken: Schema.optionalKey(PageToken)
}).annotate({ identifier: "GmailMessageList" })

export const Thread = Schema.Struct({
  id: ThreadId,
  messages: Schema.optionalKey(Schema.Array(Message))
}).annotate({ identifier: "GmailThread" })

export const LabelName = Schema.String.pipe(Schema.brand("GmailLabelName"))

export type LabelName = typeof LabelName.Type

export const Label = Schema.Struct({ id: LabelId, name: LabelName }).annotate({ identifier: "GmailLabel" })

export type Label = typeof Label.Type

export const Labels = Schema.Struct({ labels: Schema.optionalKey(Schema.Array(Label)) })

export const Sent = Schema.Struct({ id: MessageId, threadId: ThreadId }).annotate({ identifier: "GmailSent" })

export const Profile = Schema.Struct({ historyId: HistoryId }).annotate({ identifier: "GmailProfile" })

const Added = Schema.Struct({
  message: Schema.Struct({ id: MessageId, threadId: ThreadId, labelIds: Schema.optionalKey(Schema.Array(LabelId)) })
})

export const HistoryRecord = Schema.Struct({
  messagesAdded: Schema.optionalKey(Schema.Array(Added))
}).annotate({ identifier: "GmailHistoryRecord" })

export type HistoryRecord = typeof HistoryRecord.Type

export const History = Schema.Struct({
  history: Schema.optionalKey(Schema.Array(HistoryRecord)),
  historyId: HistoryId,
  nextPageToken: Schema.optionalKey(PageToken)
}).annotate({ identifier: "GmailHistory" })

export const CalendarId = Schema.NonEmptyString.pipe(Schema.brand("CalendarId"))

export type CalendarId = typeof CalendarId.Type

export const AccessRole = Schema.String.pipe(Schema.brand("CalendarAccessRole"))

export const CalendarEntry = Schema.Struct({
  id: CalendarId,
  accessRole: Schema.optionalKey(AccessRole)
}).annotate({ identifier: "CalendarListEntry" })

export type CalendarEntry = typeof CalendarEntry.Type

export const CalendarList = Schema.Struct({
  items: Schema.optionalKey(Schema.Array(CalendarEntry)),
  nextPageToken: Schema.optionalKey(PageToken)
}).annotate({ identifier: "CalendarList" })

export const EventId = Schema.NonEmptyString.pipe(Schema.brand("CalendarEventId"))

export type EventId = typeof EventId.Type

export const EventStatus = Schema.String.pipe(Schema.brand("CalendarEventStatus"))

export const Instant = Schema.String.pipe(Schema.brand("CalendarDateTime"))

export const Day = Schema.String.pipe(Schema.brand("CalendarDate"))

const ZoneName = Schema.String.pipe(Schema.brand("CalendarZone"))

export const When = Schema.Struct({
  dateTime: Schema.optionalKey(Schema.NullOr(Instant)),
  date: Schema.optionalKey(Schema.NullOr(Day)),
  timeZone: Schema.optionalKey(ZoneName)
}).annotate({ identifier: "CalendarWhen" })

export type When = typeof When.Type

export const Email = Schema.String.pipe(Schema.brand("EmailAddress"))

export const Response = Schema.String.pipe(Schema.brand("CalendarResponse"))

export const Text = Schema.String.pipe(Schema.brand("CalendarText"))

export const Link = Schema.String.pipe(Schema.brand("CalendarLink"))

export const Transparency = Schema.String.pipe(Schema.brand("CalendarTransparency"))

const Self = Schema.Boolean.pipe(Schema.brand("CalendarAttendeeSelf"))

const Organizer = Schema.Boolean.pipe(Schema.brand("CalendarAttendeeOrganizer"))

export const Attendee = Schema.Struct({
  email: Schema.optionalKey(Email),
  responseStatus: Schema.optionalKey(Response),
  self: Schema.optionalKey(Self),
  organizer: Schema.optionalKey(Organizer)
}).annotate({ identifier: "CalendarAttendee" })

export type Attendee = typeof Attendee.Type

export const EventType = Schema.String.pipe(Schema.brand("CalendarEventType"))

export const Event = Schema.Struct({
  id: EventId,
  status: Schema.optionalKey(EventStatus),
  summary: Schema.optionalKey(Text),
  description: Schema.optionalKey(Text),
  location: Schema.optionalKey(Text),
  start: Schema.optionalKey(When),
  end: Schema.optionalKey(When),
  created: Schema.optionalKey(Instant),
  updated: Schema.optionalKey(Instant),
  htmlLink: Schema.optionalKey(Link),
  organizer: Schema.optionalKey(Schema.Struct({ email: Schema.optionalKey(Email) })),
  attendees: Schema.optionalKey(Schema.Array(Attendee)),
  transparency: Schema.optionalKey(Transparency),
  eventType: Schema.optionalKey(EventType)
}).annotate({ identifier: "CalendarEvent" })

export type Event = typeof Event.Type

export const SyncToken = Schema.NonEmptyString.pipe(Schema.brand("CalendarSyncToken"))

export type SyncToken = typeof SyncToken.Type

export const Events = Schema.Struct({
  items: Schema.optionalKey(Schema.Array(Event)),
  nextPageToken: Schema.optionalKey(PageToken),
  nextSyncToken: Schema.optionalKey(SyncToken)
}).annotate({ identifier: "CalendarEvents" })

const AccessToken = Schema.NonEmptyString.pipe(Schema.brand("GoogleAccessToken"))

const Seconds = Schema.Int.pipe(Schema.brand("Seconds"))

export const Token = Schema.Struct({
  access_token: AccessToken,
  expires_in: Seconds
}).annotate({ identifier: "GoogleToken" })

export const EventPatch = Schema.Struct({
  summary: Schema.optional(Text),
  description: Schema.optional(Text),
  location: Schema.optional(Text),
  start: Schema.optional(When),
  end: Schema.optional(When),
  attendees: Schema.optional(Schema.Array(Attendee)),
  transparency: Schema.optional(Transparency)
}).annotate({ identifier: "CalendarEventPatch" })

export type EventPatch = typeof EventPatch.Type

export const Raw = Schema.String.pipe(Schema.brand("GmailRawMessage"))
