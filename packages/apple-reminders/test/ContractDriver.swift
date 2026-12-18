import Foundation

struct PatchReport: Encodable {
    let list: String
    let id: String
    let title: String?
    let notes: String
    let url: String
    let due: String
    let priority: String?
}

struct ContractInputs: Decodable {
    let listQuery: ListQueryInput
    let newReminder: NewReminderInput
    let patch: ReminderPatchInput
    let completionChange: CompletionChangeInput
    let target: ReminderTargetInput
    let dueDates: [String]
    let badDueDates: [String]
    let priorities: [String]
}

struct DueCheck: Encodable {
    let input: String
    let formatted: String?
    let hasTime: Bool
}

struct PriorityCheck: Encodable {
    let input: String
    let eventKit: Int
    let roundTripped: String
}

struct ContractOutputs: Encodable {
    let listQuery: ListQueryInput
    let newReminder: NewReminderInput
    let patch: PatchReport
    let completionChange: CompletionChangeInput
    let target: ReminderTargetInput
    let authorization: AuthorizationOutput
    let lists: ListsOutput
    let reminderFull: ReminderOutput
    let reminderMinimal: ReminderOutput
    let listing: ListingOutput
    let removed: RemovedOutput
    let failure: HelperFailure
    let dueChecks: [DueCheck]
    let badDueErrors: [String]
    let priorityChecks: [PriorityCheck]
}

func tagPatch(_ value: PatchValue<String>) -> String {
    switch value {
    case .absent: return "absent"
    case .clear: return "clear"
    case .set(let text): return "set:\(text)"
    }
}

@main
struct ContractDriver {
    static func main() {
        guard CommandLine.arguments.count == 2 else { exit(2) }
        do {
            let input = try JSONDecoder().decode(
                ContractInputs.self,
                from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
            )
            let dueChecks = try input.dueDates.map { raw -> DueCheck in
                let parts = try parseDue(raw)
                return DueCheck(input: raw, formatted: formatDue(parts), hasTime: parts.hour != nil)
            }
            let badDueErrors = input.badDueDates.map { raw -> String in
                do { _ = try parseDue(raw); return "unexpected" }
                catch let error as CodecError { return error.detail }
                catch { return "unknown" }
            }
            let priorityChecks = try input.priorities.map { raw -> PriorityCheck in
                let ek = try eventKitPriority(raw)
                return PriorityCheck(input: raw, eventKit: ek, roundTripped: wirePriority(ek))
            }

            let full = ReminderOutput(
                id: "EK-1", list: "Today", title: "Submit taxes", notes: "Include W-2",
                url: "https://example.com/taxes", due: "2026-12-18", priority: "high",
                completed: true, completedAt: "2026-12-17T16:30:00Z", modifiedAt: "2026-12-17T16:30:00Z"
            )
            let minimal = ReminderOutput(
                id: "EK-2", list: "Today", title: "Buy milk", notes: nil, url: nil,
                due: nil, priority: "none", completed: false, completedAt: nil, modifiedAt: nil
            )

            let outputs = ContractOutputs(
                listQuery: input.listQuery,
                newReminder: input.newReminder,
                patch: PatchReport(
                    list: input.patch.list, id: input.patch.id, title: input.patch.title,
                    notes: tagPatch(input.patch.notes), url: tagPatch(input.patch.url),
                    due: tagPatch(input.patch.due), priority: input.patch.priority
                ),
                completionChange: input.completionChange,
                target: input.target,
                authorization: AuthorizationOutput(status: "fullAccess", granted: true),
                lists: ListsOutput(lists: ["Today", "Groceries"]),
                reminderFull: full,
                reminderMinimal: minimal,
                listing: ListingOutput(list: "Today", reminders: [full, minimal]),
                removed: RemovedOutput(id: "EK-1"),
                failure: HelperFailure(code: "list_not_found", detail: "missing"),
                dueChecks: dueChecks,
                badDueErrors: badDueErrors,
                priorityChecks: priorityChecks
            )

            FileHandle.standardOutput.write(try makeEncoder().encode(outputs))
            FileHandle.standardOutput.write(Data("\n".utf8))
        } catch {
            FileHandle.standardError.write(Data("\(error)\n".utf8))
            exit(1)
        }
    }
}
