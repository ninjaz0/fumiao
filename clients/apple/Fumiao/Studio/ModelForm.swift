import Foundation

/// One parameter value: the server's forms use strings, numbers and booleans.
enum FormValue: Hashable, Sendable, CustomStringConvertible {
    case string(String)
    case number(Double)
    case bool(Bool)

    init?(_ json: JSON) {
        switch json {
        case let .string(value): self = .string(value)
        case let .number(value): self = .number(value)
        case let .bool(value): self = .bool(value)
        default: return nil
        }
    }

    var json: JSON {
        switch self {
        case let .string(value): .string(value)
        case let .number(value): .number(value)
        case let .bool(value): .bool(value)
        }
    }

    /// The value as JavaScript's `String(value)` would print it.
    var description: String {
        switch self {
        case let .string(value): value
        case let .number(value): JSON.format(value)
        case let .bool(value): value ? "true" : "false"
        }
    }

    var number: Double? {
        if case let .number(value) = self { return value }
        return nil
    }
}

/// Parameter values by field name.
typealias FormValues = [String: FormValue]

extension Dictionary where Key == String, Value == FormValue {
    init(_ object: JSONObject) {
        self = object.entries.reduce(into: [:]) { result, entry in
            if let value = FormValue(entry.value) { result[entry.key] = value }
        }
    }

    var json: JSON {
        .object(JSONObject(keys.sorted().map { ($0, self[$0]!.json) }))
    }
}

/// Allowed values by field name, e.g. `{"quality": [480], "seconds": [5]}`.
typealias FormCondition = [String: [FormValue]]

private func condition(_ json: JSON?) -> FormCondition {
    (json?.object?.entries ?? []).reduce(into: [:]) { result, entry in
        result[entry.key] = entry.value.array?.compactMap(FormValue.init) ?? []
    }
}

func formMatches(_ condition: FormCondition, _ values: FormValues) -> Bool {
    condition.allSatisfy { name, allowed in
        guard let value = values[name] else { return false }
        return allowed.contains(value)
    }
}

struct FormField: Equatable, Sendable {
    enum ValueType: String, Sendable { case string, integer, number, boolean }

    struct DisableRule: Equatable, Sendable {
        let when: FormCondition
        let values: [FormValue]
        let reason: String
    }

    let type: ValueType
    let title: String?
    let options: [FormValue]?
    let defaultValue: FormValue?
    let minimum: Double?
    let maximum: Double?
    let minLength: Int?
    let maxLength: Int?
    let visibleWhen: FormCondition?
    let disableWhen: [DisableRule]
    let optionLabels: [String: String]
    let uiHint: String?

    init(_ json: JSON) {
        type = ValueType(rawValue: json["type"]?.string ?? "string") ?? .string
        title = json["title"]?.string
        options = json["enum"]?.array?.compactMap(FormValue.init)
        defaultValue = json["default"].flatMap(FormValue.init)
        minimum = json["minimum"]?.double
        maximum = json["maximum"]?.double
        minLength = json["minLength"]?.int
        maxLength = json["maxLength"]?.int
        visibleWhen = json["visibleWhen"].map { condition($0) }
        disableWhen = (json["disableWhen"]?.array ?? []).map {
            DisableRule(when: condition($0["when"]), values: $0["values"]?.array?.compactMap(FormValue.init) ?? [],
                        reason: $0["reason"]?.string ?? "当前不可用")
        }
        optionLabels = (json["optionLabels"]?.object?.entries ?? []).reduce(into: [:]) { $0[$1.key] = $1.value.string }
        uiHint = json["uiHint"]?.string
    }

    func accepts(_ value: FormValue) -> Bool {
        if let options, !options.contains(value) { return false }
        switch (type, value) {
        case let (.string, .string(text)):
            let count = text.unicodeScalars.count
            return count >= (minLength ?? 0) && count <= (maxLength ?? .max)
        case (.boolean, .bool):
            return true
        case let (.integer, .number(number)), let (.number, .number(number)):
            guard number.isFinite else { return false }
            if type == .integer, number.rounded() != number || abs(number) > 9_007_199_254_740_991 { return false }
            return number >= (minimum ?? -.infinity) && number <= (maximum ?? .infinity)
        default:
            return false
        }
    }

    func label(for value: FormValue) -> String {
        optionLabels[value.description] ?? value.description
    }
}

struct ReferenceLimits: Equatable, Sendable {
    var min: Int
    var max: Int
    var images: Int?
    var videos: Int?
    var audios: Int?
    var minSeconds: Double?
    var maxSeconds: Double?
}

/// Public, serializable controls for one model (`@fumiao/plugin-sdk/model-form`).
struct ModelForm: Equatable, Sendable {
    let fields: [(name: String, field: FormField)]
    let required: Set<String>
    let combinations: [FormCondition]?
    let tiers: [(tier: String, when: FormCondition)]
    let references: ReferenceLimits
    let referenceModes: [String]
    let fastSteps: Int?
    let parameterObject: Bool

    static func == (lhs: ModelForm, rhs: ModelForm) -> Bool {
        lhs.fields.map(\.name) == rhs.fields.map(\.name) && lhs.fields.map(\.field) == rhs.fields.map(\.field)
            && lhs.required == rhs.required && lhs.combinations == rhs.combinations
            && lhs.tiers.map(\.tier) == rhs.tiers.map(\.tier) && lhs.references == rhs.references
            && lhs.referenceModes == rhs.referenceModes && lhs.fastSteps == rhs.fastSteps
            && lhs.parameterObject == rhs.parameterObject
    }

    init?(_ json: JSON) {
        guard let fieldObject = json["fields"]?.object else { return nil }
        fields = fieldObject.entries.map { ($0.key, FormField($0.value)) }
        required = Set(json["required"]?.strings ?? [])
        combinations = json["combinations"]?.array?.map { condition($0) }
        tiers = (json["tiers"]?.array ?? []).compactMap { entry in
            guard let tier = entry["tier"]?.string else { return nil }
            return (tier, condition(entry["when"]))
        }
        let refs = json["references"]
        let counts = refs?["counts"]
        references = ReferenceLimits(
            min: refs?["min"]?.int ?? 0, max: refs?["max"]?.int ?? 0,
            images: counts?["image"]?.int, videos: counts?["video"]?.int, audios: counts?["audio"]?.int,
            minSeconds: refs?["minSeconds"]?.double, maxSeconds: refs?["maxSeconds"]?.double)
        referenceModes = json["referenceModes"]?.strings ?? []
        fastSteps = json["fastSteps"]?.int
        parameterObject = json["parameterObject"]?.bool ?? false
    }

    func field(_ name: String) -> FormField? { fields.first { $0.name == name }?.field }

    struct FieldState: Equatable {
        var visible = true
        var disabled = false
        var disabledReason: String?
        var disabledOptions: [FormValue: String] = [:]
    }

    /// Which fields show, and which options are unavailable, for the values chosen so far.
    func constraints(_ values: FormValues) -> [String: FieldState] {
        var result: [String: FieldState] = [:]
        for (name, field) in fields {
            var state = FieldState()
            state.visible = field.visibleWhen.map { formMatches($0, values) } ?? true
            for rule in field.disableWhen where formMatches(rule.when, values) {
                if rule.values.isEmpty {
                    state.disabled = true
                    state.disabledReason = state.disabledReason ?? rule.reason
                } else {
                    for value in rule.values where state.disabledOptions[value] == nil {
                        state.disabledOptions[value] = rule.reason
                    }
                }
            }
            if let options = field.options, let combinations, !combinations.isEmpty {
                for option in options where state.disabledOptions[option] == nil {
                    let supported = combinations.contains { $0[name].map { $0.contains(option) } ?? true }
                    if !supported { state.disabledOptions[option] = "当前模型不支持此选项" }
                }
            }
            result[name] = state
        }
        return result
    }

    /// Picks the legal combination that keeps most of `values`; an explicitly edited field wins.
    func normalized(_ values: FormValues, edited: String? = nil) -> FormValues {
        let rules = combinations ?? [[:]]
        let candidates = rules.filter { rule in
            guard let edited, let allowed = rule[edited] else { return true }
            guard let value = values[edited] else { return false }
            return allowed.contains(value)
        }
        var preferred: FormValues = [:]
        for (name, field) in fields { if let value = field.defaultValue { preferred[name] = value } }
        preferred.merge(values) { $1 }
        func score(_ rule: FormCondition) -> Int {
            rule.filter { name, allowed in preferred[name].map { !allowed.contains($0) } ?? true }.count
        }
        let rule = candidates.enumerated()
            .min { lhs, rhs in
                let (left, right) = (score(lhs.element), score(rhs.element))
                return left == right ? lhs.offset < rhs.offset : left < right
            }?.element ?? [:]

        var draft: FormValues = [:]
        for (name, field) in fields {
            let allowed = rule[name] ?? field.options
            if let old = values[name], field.accepts(old), allowed?.contains(old) ?? true {
                draft[name] = old
                continue
            }
            if let initial = field.defaultValue, allowed?.contains(initial) ?? true {
                draft[name] = initial
            } else if rule[name] != nil || required.contains(name) {
                if let first = allowed?.first {
                    draft[name] = first
                } else if field.type == .boolean {
                    draft[name] = .bool(false)
                }
            }
        }

        let evaluated = constraints(draft)
        for (name, field) in fields {
            guard let state = evaluated[name] else { continue }
            if !state.visible {
                draft[name] = nil
                continue
            }
            if let current = draft[name], state.disabledOptions[current] != nil {
                let allowed = (rule[name] ?? field.options ?? []).filter { state.disabledOptions[$0] == nil }
                draft[name] = allowed.first
            }
        }
        return draft
    }

    /// The first problem with `values`, or an empty string.
    func problem(_ values: FormValues) -> String {
        let evaluated = constraints(values)
        for (name, field) in fields {
            guard let state = evaluated[name], state.visible else { continue }
            let label = field.title ?? name
            if let value = values[name] {
                if !field.accepts(value) { return label + "的值无效" }
                if let reason = state.disabledOptions[value] { return "\(label)：\(reason)" }
            } else if required.contains(name), !state.disabled {
                return "请填写" + label
            }
        }
        if let combinations, !combinations.contains(where: { formMatches($0, values) }) {
            return "模型不支持这组参数"
        }
        return ""
    }

    /// The price tier the values select, when exactly one matches.
    func tier(for values: FormValues) -> String? {
        let matching = tiers.filter { formMatches($0.when, values) }
        return matching.count == 1 ? matching[0].tier : nil
    }

    func standardSteps(_ value: Int?) -> Int {
        let field = field("sampling_steps")
        if let value, value != fastSteps, field?.options?.contains(.number(Double(value))) == true { return value }
        return Int(field?.defaultValue?.number ?? 20)
    }
}
