import Foundation

enum CodecError: Error, Equatable {
    case invalidPriority
    case invalidDueDate
    case invalidDueTimestamp
    case invalidURL

    var detail: String {
        switch self {
        case .invalidPriority:
            return "invalid priority"
        case .invalidDueDate:
            return "invalid due date"
        case .invalidDueTimestamp:
            return "invalid due timestamp"
        case .invalidURL:
            return "invalid url"
        }
    }
}

struct HelperFailure: Encodable {
    let code: String
    let detail: String?
}

struct AuthorizationOutput: Encodable {
    let status: String
    let granted: Bool
}

struct ListsOutput: Encodable {
    let lists: [String]
}

struct ReminderOutput: Encodable {
    let id: String
    let list: String
    let title: String
    let notes: String?
    let url: String?
    let due: String?
    let priority: String
    let completed: Bool
    let completedAt: String?
    let modifiedAt: String?
}

struct ListingOutput: Encodable {
    let list: String
    let reminders: [ReminderOutput]
}

struct RemovedOutput: Encodable {
    let id: String
}

struct ListQueryInput: Codable {
    let list: String
    let includeCompleted: Bool?
}

struct NewReminderInput: Codable {
    let list: String
    let title: String
    let notes: String?
    let url: String?
    let due: String?
    let priority: String?
}

enum PatchValue<T: Decodable> {
    case absent
    case clear
    case set(T)
}

struct ReminderPatchInput: Decodable {
    let list: String
    let id: String
    let title: String?
    let notes: PatchValue<String>
    let url: PatchValue<String>
    let due: PatchValue<String>
    let priority: String?

    enum CodingKeys: String, CodingKey {
        case list
        case id
        case title
        case notes
        case url
        case due
        case priority
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        list = try container.decode(String.self, forKey: .list)
        id = try container.decode(String.self, forKey: .id)
        title = try container.decodeIfPresent(String.self, forKey: .title)
        priority = try container.decodeIfPresent(String.self, forKey: .priority)
        notes = try Self.decodePatch(container, forKey: .notes)
        url = try Self.decodePatch(container, forKey: .url)
        due = try Self.decodePatch(container, forKey: .due)
    }

    private static func decodePatch(
        _ container: KeyedDecodingContainer<CodingKeys>,
        forKey key: CodingKeys
    ) throws -> PatchValue<String> {
        guard container.contains(key) else {
            return .absent
        }
        if try container.decodeNil(forKey: key) {
            return .clear
        }
        return .set(try container.decode(String.self, forKey: key))
    }
}

struct CompletionChangeInput: Codable {
    let list: String
    let id: String
    let completed: Bool
}

struct ReminderTargetInput: Codable {
    let list: String
    let id: String
}

func makeEncoder() -> JSONEncoder {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    return encoder
}

func wirePriority(_ priority: Int) -> String {
    switch priority {
    case 0:
        return "none"
    case 1...4:
        return "high"
    case 5:
        return "medium"
    case 6...9:
        return "low"
    default:
        return priority < 0 ? "none" : "low"
    }
}

func eventKitPriority(_ priority: String) throws -> Int {
    switch priority {
    case "none":
        return 0
    case "high":
        return 1
    case "medium":
        return 5
    case "low":
        return 9
    default:
        throw CodecError.invalidPriority
    }
}

func formatUTC(_ date: Date?) -> String? {
    guard let date else {
        return nil
    }
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime]
    formatter.timeZone = TimeZone(secondsFromGMT: 0)
    return formatter.string(from: date)
}

func formatDue(_ components: DateComponents?) -> String? {
    guard let components,
          let year = components.year,
          let month = components.month,
          let day = components.day
    else {
        return nil
    }

    if let hour = components.hour, let minute = components.minute {
        var calendar = Calendar(identifier: .gregorian)
        let zone = components.timeZone ?? TimeZone.current
        calendar.timeZone = zone

        var full = DateComponents()
        full.year = year
        full.month = month
        full.day = day
        full.hour = hour
        full.minute = minute
        full.second = components.second ?? 0
        full.timeZone = zone

        if let date = calendar.date(from: full) {
            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withInternetDateTime]
            formatter.timeZone = zone
            return formatter.string(from: date)
        }
    }

    return String(format: "%04d-%02d-%02d", year, month, day)
}

func parseDateOnly(_ value: String) -> DateComponents? {
    let parts = value.split(separator: "-", omittingEmptySubsequences: false)
    guard parts.count == 3,
          parts[0].count == 4,
          parts[1].count == 2,
          parts[2].count == 2,
          let year = Int(parts[0]),
          let month = Int(parts[1]),
          let day = Int(parts[2])
    else {
        return nil
    }

    var gregorian = Calendar(identifier: .gregorian)
    gregorian.timeZone = TimeZone(secondsFromGMT: 0) ?? TimeZone.gmt

    var probe = DateComponents()
    probe.year = year
    probe.month = month
    probe.day = day

    guard let date = gregorian.date(from: probe) else {
        return nil
    }
    let check = gregorian.dateComponents([.year, .month, .day], from: date)
    guard check.year == year, check.month == month, check.day == day else {
        return nil
    }

    var result = DateComponents()
    result.calendar = Calendar(identifier: .gregorian)
    result.year = year
    result.month = month
    result.day = day
    return result
}

func normalizeTimedISO(_ value: String) -> String {
    guard let tIndex = value.firstIndex(of: "T") else {
        return value
    }
    let timePart = value[value.index(after: tIndex)...]
    let offsetIndex = timePart.firstIndex(where: { $0 == "Z" || $0 == "+" || $0 == "-" })
    guard let offsetIndex else {
        return value
    }
    let clockPart = timePart[..<offsetIndex]
    let colonCount = clockPart.filter { $0 == ":" }.count
    if colonCount == 1 {
        return String(value[..<offsetIndex]) + ":00" + String(value[offsetIndex...])
    }
    return value
}

func parseDue(_ value: String) throws -> DateComponents {
    if !value.contains("T") {
        guard let components = parseDateOnly(value) else {
            throw CodecError.invalidDueDate
        }
        return components
    }

    let normalized = normalizeTimedISO(value)
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime]

    guard let date = formatter.date(from: normalized) else {
        throw CodecError.invalidDueTimestamp
    }

    var gregorian = Calendar(identifier: .gregorian)
    gregorian.timeZone = TimeZone.current

    var components = gregorian.dateComponents(
        [.year, .month, .day, .hour, .minute, .second, .timeZone],
        from: date
    )
    components.calendar = gregorian
    return components
}

func parseURL(_ value: String) throws -> URL {
    guard !value.isEmpty, let url = URL(string: value) else {
        throw CodecError.invalidURL
    }
    return url
}
