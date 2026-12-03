import SwiftUI

/// The selected model's parameters, drawn from its server-side form so new models need no
/// app update.
struct ParameterFields: View {
    let session: StudioSession
    let snapshot: StudioSnapshot
    @State private var showsAdvanced = false

    private static let advanced: Set<String> = ["seed", "sampling_steps"]

    var body: some View {
        let draft = session.draft
        if let form = snapshot.forms[draft.model], snapshot.flowSpec(draft.model) == nil {
            let values = form.parameterObject ? (draft.params ?? [:]) : draft.legacyValues
            let states = form.constraints(values)
            let fields = form.fields.filter { name, _ in
                (states[name]?.visible ?? true) && (form.parameterObject || Self.legacyFields.contains(name))
            }
            // A field with one legal value is a fact about the model, not a choice.
            let fixed = fields.filter { name, field in
                !Self.advanced.contains(name) && Self.usableOptions(field, states[name]).count == 1
            }
            let primary = fields.filter { name, field in
                !Self.advanced.contains(name) && Self.usableOptions(field, states[name]).count != 1
            }
            let advanced = fields.filter { name, field in
                Self.advanced.contains(name) && (name == "seed" || Self.usableOptions(field, states[name]).count > 1)
            }
            let summary = fixed.map { name, field in
                Self.optionLabel(name, DraftRules.value(snapshot, draft, field: name) ?? Self.usableOptions(field, states[name])[0], field)
            }
            if !primary.isEmpty || !advanced.isEmpty || !summary.isEmpty {
                VStack(alignment: .leading, spacing: 12) {
                    if !primary.isEmpty || !advanced.isEmpty {
                        Text("参数").font(.subheadline.weight(.semibold))
                    }
                    if !summary.isEmpty {
                        Label(summary.joined(separator: " · "), systemImage: "slider.horizontal.below.rectangle")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .accessibilityLabel("规格：" + summary.joined(separator: "，"))
                            .accessibilityIdentifier("composer.spec")
                    }
                    if !primary.isEmpty {
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 180), spacing: 12, alignment: .leading)],
                                  alignment: .leading, spacing: 12) {
                            ForEach(primary, id: \.name) { name, field in
                                control(name: name, field: field, state: states[name], form: form)
                            }
                        }
                    }
                    if !advanced.isEmpty {
                        DisclosureGroup("高级", isExpanded: $showsAdvanced) {
                            LazyVGrid(columns: [GridItem(.adaptive(minimum: 180), spacing: 12, alignment: .leading)],
                                      alignment: .leading, spacing: 12) {
                                ForEach(advanced, id: \.name) { name, field in
                                    control(name: name, field: field, state: states[name], form: form)
                                }
                            }
                            .padding(.top, 8)
                        }
                        .accessibilityIdentifier("composer.advanced")
                    }
                }
            }
        } else if let flow = snapshot.flowSpec(draft.model) {
            Label([flow.ratio, flow.seconds.map { "\($0) 秒" }, flow.resolution].compactMap { $0 }.joined(separator: " · "),
                  systemImage: "slider.horizontal.below.rectangle")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .accessibilityIdentifier("composer.spec")
        }
    }

    static func usableOptions(_ field: FormField, _ state: ModelForm.FieldState?) -> [FormValue] {
        (field.options ?? []).filter { state?.disabledOptions[$0] == nil }
    }

    /// Legacy forms list parameters the composer manages itself.
    private static let legacyFields: Set<String> = ["ratio", "quality", "seconds", "resolution", "image_quality", "sampling_steps", "seed"]

    @ViewBuilder
    private func control(name: String, field: FormField, state: ModelForm.FieldState?, form: ModelForm) -> some View {
        let label = Self.title(name, field)
        let current = DraftRules.value(snapshot, session.draft, field: name)
        if name == "seed" {
            LabeledContent(label) {
                TextField("随机", text: Binding(
                    get: { session.draft.params?["seed"]?.description ?? session.draft.seed },
                    set: { text in
                        let digits = String(text.filter(\.isNumber).prefix(16))
                        if form.parameterObject {
                            if let value = Double(digits) { session.setParameter("seed", .number(value)) }
                        } else {
                            session.update { $0.seed = digits }
                        }
                    }))
                    .textFieldStyle(.roundedBorder)
                    .frame(maxWidth: 160)
                    #if os(iOS)
                    .keyboardType(.numberPad)
                    #endif
            }
            .accessibilityIdentifier("composer.param.seed")
        } else if let options = field.options, !options.isEmpty {
            let usable = options.filter { state?.disabledOptions[$0] == nil }
            LabeledContent(label) {
                Picker(label, selection: Binding(
                    get: { current ?? usable.first ?? options[0] },
                    set: { session.setParameter(name, $0) })) {
                    ForEach(usable, id: \.self) { option in
                        Text(Self.optionLabel(name, option, field)).tag(option)
                    }
                }
                .labelsHidden()
                .pickerStyle(.menu)
                .fixedSize()
                .disabled(state?.disabled == true)
            }
            .help(state?.disabledReason ?? "")
            .accessibilityIdentifier("composer.param.\(name)")
        } else if field.type == .boolean {
            Toggle(label, isOn: Binding(
                get: { current == .bool(true) },
                set: { session.setParameter(name, .bool($0)) }))
                .accessibilityIdentifier("composer.param.\(name)")
        } else if field.type == .string {
            LabeledContent(label) {
                TextField(label, text: Binding(
                    get: { current?.description ?? "" },
                    set: { session.setParameter(name, .string(String($0.prefix(field.maxLength ?? 300)))) }))
                    .textFieldStyle(.roundedBorder)
            }
            .accessibilityIdentifier("composer.param.\(name)")
        } else {
            LabeledContent(label) {
                TextField(label, value: Binding(
                    get: { current?.number ?? field.defaultValue?.number ?? 0 },
                    set: { session.setParameter(name, .number($0)) }), format: .number)
                    .textFieldStyle(.roundedBorder)
                    .frame(maxWidth: 120)
            }
            .accessibilityIdentifier("composer.param.\(name)")
        }
    }

    static func title(_ name: String, _ field: FormField) -> String {
        if let title = field.title, !title.isEmpty { return title }
        switch name {
        case "ratio": return "画面比例"
        case "quality": return "清晰度"
        case "seconds": return "时长"
        case "resolution": return "分辨率"
        case "image_quality": return "画质"
        case "sampling_steps": return "采样步数"
        case "seed": return "随机种子"
        case "size": return "尺寸"
        default: return name
        }
    }

    static func optionLabel(_ name: String, _ value: FormValue, _ field: FormField) -> String {
        if let label = field.optionLabels[value.description] { return label }
        switch (name, value) {
        case ("quality", .number): return "\(value.description)P"
        case ("seconds", .number): return "\(value.description) 秒"
        case ("size", .string(let size)): return size.replacingOccurrences(of: "x", with: "×")
        case ("image_quality", .string("low")): return "草稿"
        case ("image_quality", .string("medium")): return "标准"
        case ("image_quality", .string("high")): return "高清"
        default: return value.description
        }
    }
}
