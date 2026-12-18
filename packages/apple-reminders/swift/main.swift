import EventKit
import Foundation

final class Box<T>: @unchecked Sendable {
    var value: T
    init(_ value: T) { self.value = value }
}

func fail(_ code: String, detail: String? = nil, exitCode: Int32) -> Never {
    if let data = try? makeEncoder().encode(HelperFailure(code: code, detail: detail)) {
        FileHandle.standardError.write(data)
        FileHandle.standardError.write(Data("\n".utf8))
    }
    exit(exitCode)
}

func writeJSON<T: Encodable>(_ value: T) {
    do {
        FileHandle.standardOutput.write(try makeEncoder().encode(value))
        FileHandle.standardOutput.write(Data("\n".utf8))
    } catch {
        fail("eventkit_error", detail: "could not encode output", exitCode: 5)
    }
}

func unwrapCodec<T>(_ work: () throws -> T) -> T {
    do {
        return try work()
    } catch let error as CodecError {
        fail("invalid_input", detail: error.detail, exitCode: 4)
    } catch {
        fail("invalid_input", detail: "invalid input", exitCode: 4)
    }
}

func statusName(_ status: EKAuthorizationStatus) -> String {
    switch status {
    case .notDetermined: return "notDetermined"
    case .restricted: return "restricted"
    case .denied: return "denied"
    case .fullAccess: return "fullAccess"
    case .writeOnly: return "writeOnly"
    @unknown default: return "denied"
    }
}

func requireFullAccess() {
    guard EKEventStore.authorizationStatus(for: .reminder) == .fullAccess else {
        fail("permission_denied", exitCode: 2)
    }
}

func decodeInput<T: Decodable>(_ type: T.Type, from args: [String]) -> T {
    guard args.count == 2, args[0] == "--input-path" else {
        fail("invalid_input", detail: "expected --input-path <file>", exitCode: 4)
    }
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: args[1])) else {
        fail("invalid_input", detail: "could not read input file", exitCode: 4)
    }
    do {
        return try JSONDecoder().decode(type, from: data)
    } catch {
        fail("invalid_input", detail: "invalid json input", exitCode: 4)
    }
}

func findCalendar(in store: EKEventStore, named listName: String) -> EKCalendar {
    guard let calendar = store.calendars(for: .reminder).first(where: { $0.title == listName }) else {
        fail("list_not_found", exitCode: 3)
    }
    return calendar
}

func fetchReminders(in store: EKEventStore, calendar: EKCalendar) -> [EKReminder] {
    let predicate = store.predicateForReminders(in: [calendar])
    let semaphore = DispatchSemaphore(value: 0)
    let resultBox = Box<[EKReminder]?>(nil)

    store.fetchReminders(matching: predicate) { reminders in
        resultBox.value = reminders
        semaphore.signal()
    }

    if semaphore.wait(timeout: .now() + .seconds(25)) == .timedOut {
        fail("eventkit_error", detail: "fetch reminders timed out", exitCode: 5)
    }
    guard let reminders = resultBox.value else {
        fail("eventkit_error", detail: "could not fetch reminders", exitCode: 5)
    }
    return reminders
}

func reminderIdentifier(_ reminder: EKReminder) -> String {
    let external: String? = reminder.calendarItemExternalIdentifier
    if let external, !external.isEmpty { return external }
    return reminder.calendarItemIdentifier
}

func loadTarget(list: String, id: String) -> (EKEventStore, EKReminder) {
    let store = EKEventStore()
    let calendar = findCalendar(in: store, named: list)
    let reminders = fetchReminders(in: store, calendar: calendar)
    guard let match = reminders.first(where: {
        reminderIdentifier($0) == id || $0.calendarItemExternalIdentifier == id || $0.calendarItemIdentifier == id
    }) else {
        fail("reminder_not_found", exitCode: 3)
    }
    return (store, match)
}

func save(_ reminder: EKReminder, in store: EKEventStore, listName: String) {
    do {
        try store.save(reminder, commit: true)
    } catch {
        fail("eventkit_error", detail: "could not save reminder", exitCode: 5)
    }
    writeJSON(outputReminder(reminder, listName: listName))
}

func applyPatch<T>(_ patch: PatchValue<String>, to current: inout T?, parse: (String) throws -> T) {
    switch patch {
    case .absent: break
    case .clear: current = nil
    case .set(let value): current = unwrapCodec { try parse(value) }
    }
}

func outputReminder(_ reminder: EKReminder, listName: String) -> ReminderOutput {
    let rawTitle = reminder.title ?? ""
    return ReminderOutput(
        id: reminderIdentifier(reminder),
        list: listName,
        title: rawTitle.isEmpty ? "(untitled)" : rawTitle,
        notes: reminder.notes,
        url: reminder.url?.absoluteString,
        due: formatDue(reminder.dueDateComponents),
        priority: wirePriority(reminder.priority),
        completed: reminder.isCompleted,
        completedAt: formatUTC(reminder.completionDate),
        modifiedAt: formatUTC(reminder.lastModifiedDate)
    )
}

func runAuthorize() {
    let store = EKEventStore()
    let semaphore = DispatchSemaphore(value: 0)
    let grantedBox = Box(false)

    store.requestFullAccessToReminders { granted, _ in
        grantedBox.value = granted
        semaphore.signal()
    }

    guard semaphore.wait(timeout: .now() + .seconds(60)) == .success else {
        fail("eventkit_error", detail: "authorization timed out", exitCode: 5)
    }
    let status = EKEventStore.authorizationStatus(for: .reminder)
    writeJSON(AuthorizationOutput(status: statusName(status), granted: grantedBox.value || status == .fullAccess))
}

func runLists() {
    requireFullAccess()
    writeJSON(ListsOutput(lists: EKEventStore().calendars(for: .reminder).map(\.title)))
}

func runList(args: [String]) {
    requireFullAccess()
    let query = decodeInput(ListQueryInput.self, from: args)
    let store = EKEventStore()
    let calendar = findCalendar(in: store, named: query.list)
    let includeCompleted = query.includeCompleted ?? false
    let reminders = fetchReminders(in: store, calendar: calendar)
        .filter { includeCompleted || !$0.isCompleted }
        .map { outputReminder($0, listName: query.list) }
    writeJSON(ListingOutput(list: query.list, reminders: reminders))
}

func runAdd(args: [String]) {
    requireFullAccess()
    let input = decodeInput(NewReminderInput.self, from: args)
    guard !input.title.isEmpty else {
        fail("invalid_input", detail: "title must not be empty", exitCode: 4)
    }

    let store = EKEventStore()
    let reminder = EKReminder(eventStore: store)
    reminder.calendar = findCalendar(in: store, named: input.list)
    reminder.title = input.title
    reminder.notes = input.notes
    if let rawURL = input.url { reminder.url = unwrapCodec { try parseURL(rawURL) } }
    if let rawDue = input.due { reminder.dueDateComponents = unwrapCodec { try parseDue(rawDue) } }
    if let rawPriority = input.priority { reminder.priority = unwrapCodec { try eventKitPriority(rawPriority) } }
    save(reminder, in: store, listName: input.list)
}

func runUpdate(args: [String]) {
    requireFullAccess()
    let patch = decodeInput(ReminderPatchInput.self, from: args)
    let (store, reminder) = loadTarget(list: patch.list, id: patch.id)

    if let title = patch.title {
        guard !title.isEmpty else { fail("invalid_input", detail: "title must not be empty", exitCode: 4) }
        reminder.title = title
    }
    applyPatch(patch.notes, to: &reminder.notes) { $0 }
    applyPatch(patch.url, to: &reminder.url, parse: parseURL)
    applyPatch(patch.due, to: &reminder.dueDateComponents, parse: parseDue)
    if let priority = patch.priority { reminder.priority = unwrapCodec { try eventKitPriority(priority) } }
    save(reminder, in: store, listName: patch.list)
}

func runComplete(args: [String]) {
    requireFullAccess()
    let change = decodeInput(CompletionChangeInput.self, from: args)
    let (store, reminder) = loadTarget(list: change.list, id: change.id)
    reminder.isCompleted = change.completed
    reminder.completionDate = change.completed ? Date() : nil
    save(reminder, in: store, listName: change.list)
}

func runRemove(args: [String]) {
    requireFullAccess()
    let target = decodeInput(ReminderTargetInput.self, from: args)
    let (store, reminder) = loadTarget(list: target.list, id: target.id)
    let removedId = reminderIdentifier(reminder)
    do {
        try store.remove(reminder, commit: true)
    } catch {
        fail("eventkit_error", detail: "could not remove reminder", exitCode: 5)
    }
    writeJSON(RemovedOutput(id: removedId))
}

let arguments = Array(CommandLine.arguments.dropFirst())
guard let subcommand = arguments.first else {
    fail("invalid_input", detail: "missing subcommand", exitCode: 4)
}

let rest = Array(arguments.dropFirst())
switch subcommand {
case "authorize": runAuthorize()
case "lists": runLists()
case "list": runList(args: rest)
case "add": runAdd(args: rest)
case "update": runUpdate(args: rest)
case "complete": runComplete(args: rest)
case "remove": runRemove(args: rest)
default: fail("invalid_input", detail: "unknown subcommand", exitCode: 4)
}
