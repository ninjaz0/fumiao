import Foundation

/// What is being written in the composer. Mirrors the web studio's draft, so a draft
/// follows the same model, parameter and pricing rules on every client.
struct Draft: Equatable, Sendable {
    static let defaultVideoModel = "MiniMax H3"
    static let defaultAudioModel = "breeze-tts-2"

    var kind: CreationKind = .video
    var videoModel = Draft.defaultVideoModel
    var imageModel = ""
    var audioModel = Draft.defaultAudioModel
    var prompt = ""
    var voiceDescription = ""
    var ratio = "16:9"
    var quality = "480"
    var seconds = "5"
    var samplingSteps = 20
    var fastMode = false
    var seed = ""
    var imageQuality = "medium"
    var resolution = "1K"
    /// Values of models whose form is a parameter object.
    var params: FormValues?
    /// Multi-reference video models (`referenceModes`): `reference` or `frames`.
    var usesReferenceMode = false
    var h3Mode = "reference"
    var firstFrame: String?
    var lastFrame: String?
    /// The earlier video a continuation model extends.
    var flowSourceJob: Int?
    var refs: [String] = []
    var parent: Int?
    /// Sent as `uid`: the same draft submitted twice creates one job.
    var submitID = UUID()

    var model: String {
        switch kind {
        case .video: videoModel
        case .image: imageModel
        case .audio: audioModel
        }
    }

    var usesFrames: Bool { usesReferenceMode && h3Mode == "frames" }

    /// The references a request sends: the frames in first/last-frame mode, otherwise the list.
    var activeReferences: [String] {
        guard kind != .audio else { return [] }
        if usesFrames {
            var seen: Set<String> = []
            return [firstFrame, lastFrame].compactMap { $0 }.filter { seen.insert($0).inserted }
        }
        return refs
    }

    /// Whether replacing this draft would lose anything someone wrote or chose.
    var hasContent: Bool {
        !prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !refs.isEmpty || firstFrame != nil
            || lastFrame != nil || parent != nil || flowSourceJob != nil || !voiceDescription.isEmpty || !seed.isEmpty
    }

    mutating func choose(_ model: String) {
        switch kind {
        case .video: videoModel = model
        case .image: imageModel = model
        case .audio: audioModel = model
        }
    }

    /// The legacy parameter fields, as the price tiers name them.
    var legacyValues: FormValues {
        var values: FormValues = [
            "ratio": .string(ratio),
            "resolution": .string(resolution),
            "image_quality": .string(imageQuality),
        ]
        if let quality = Double(quality) { values["quality"] = .number(quality) }
        if let seconds = Double(seconds) { values["seconds"] = .number(seconds) }
        return values
    }
}

/// The quote for one draft from `/api/estimate`. Published routes charge at most
/// `maxCharge`; the job must carry the same revisions so a price change is caught.
struct MediaQuote: Equatable, Sendable {
    let priceRevision: Int
    let routeRevision: String
    let priceRevisionID: String
    let maxCharge: Decimal
    let maxChargeText: String

    init?(_ json: JSON) {
        guard let priceRevision = json["price_revision"]?.int,
              let routeRevision = json["route_revision"]?.string,
              let priceRevisionID = json["price_revision_id"]?.string,
              let text = json["max_charge"]?.string, let maxCharge = Credits.decimal(.string(text))
        else { return nil }
        self.priceRevision = priceRevision
        self.routeRevision = routeRevision
        self.priceRevisionID = priceRevisionID
        self.maxCharge = maxCharge
        maxChargeText = text
    }
}

/// The price shown next to the generate button.
struct PriceState: Equatable {
    enum Kind: Equatable {
        case estimating
        case unpriced
        case price(Decimal, maximum: Bool)
    }

    var kind: Kind
    var allowed: Bool
    var available: Decimal

    var label: String {
        switch kind {
        case .estimating: return "正在估价"
        case .unpriced: return "未定价"
        case let .price(amount, maximum):
            let value = Self.format(amount)
            return (maximum ? "最高 \(value) 积分" : "\(value) 积分") + (allowed ? "" : " · 余额不足")
        }
    }

    static func format(_ amount: Decimal) -> String {
        NSDecimalNumber(decimal: amount).stringValue
    }
}

/// The rules that shape a draft, ported from `apps/web/studio/state.ts`.
enum DraftRules {
    /// A fresh draft: video first, preferring a priced model that a plain text prompt can use.
    static func opening(_ state: StudioSnapshot, kind: CreationKind = .video) -> Draft {
        var base = Draft()
        base.kind = kind
        if kind == .image { base.imageModel = state.defaultImageModel }
        var first: Draft?
        var firstPriced: Draft?
        for model in state.openingModels(for: kind) {
            var candidate = base
            candidate.choose(model)
            let draft = normalize(state, candidate)
            if first == nil { first = draft }
            guard isPriced(state, draft) else { continue }
            if firstPriced == nil { firstPriced = draft }
            if problem(state, draft).isEmpty { return draft }
        }
        if let draft = firstPriced ?? first { return draft }
        var empty = base
        empty.choose("")
        return normalize(state, empty)
    }

    /// Switches the creation type, keeping the type's model when it is still usable.
    static func switching(_ state: StudioSnapshot, _ draft: Draft, to kind: CreationKind) -> Draft {
        var next = draft
        next.kind = kind
        // References stay with the draft while it is speech, which never sends them.
        let available = state.openingModels(for: kind)
        if !available.contains(next.model) {
            if available.isEmpty { return opening(state, kind: kind).with(prompt: draft.prompt) }
            next.choose(available[0])
            next.params = nil
        }
        return normalize(state, next)
    }

    /// Makes parameters legal for the selected model.
    static func normalize(_ state: StudioSnapshot, _ draft: Draft) -> Draft {
        var next = draft
        let model = draft.model
        let form = state.forms[model]
        if let flow = state.flowSpec(model) {
            next.params = nil
            next.usesReferenceMode = false
            if flow.mode != "extend" { next.flowSourceJob = nil }
            next.ratio = flow.ratio ?? draft.ratio
            next.seconds = flow.seconds.map(String.init) ?? draft.seconds
            next.resolution = flow.resolution == "原生" ? "1K" : (flow.resolution ?? "1K")
            next.imageQuality = "medium"
            next.seed = ""
            next.fastMode = false
            next.samplingSteps = 20
            return next
        }
        let native = state.isPublished(model)
        var values: FormValues = [:]
        if let form {
            let source = native ? (draft.params ?? [:]) : draft.legacyValues.merging(draft.params ?? [:]) { $1 }
            values = form.normalized(source)
        }
        next.usesReferenceMode = draft.kind == .video && !(form?.referenceModes.isEmpty ?? true)
        next.flowSourceJob = nil
        if next.usesReferenceMode, let modes = form?.referenceModes, !modes.contains(next.h3Mode) {
            next.h3Mode = modes.first ?? "reference"
        }
        next.params = form?.parameterObject == true ? values : nil
        next.ratio = values["ratio"]?.description ?? draft.ratio
        if !native { next.quality = values["quality"]?.description ?? draft.quality }
        next.seconds = values["seconds"]?.description ?? draft.seconds
        next.resolution = values["resolution"]?.description ?? draft.resolution
        next.imageQuality = values["image_quality"]?.description ?? draft.imageQuality
        next.fastMode = (form?.fastSteps).map { draft.fastMode || draft.samplingSteps == $0 } ?? false
        next.samplingSteps = form?.standardSteps(draft.samplingSteps) ?? 20
        let seed = draft.seed.trimmingCharacters(in: .whitespaces)
        next.seed = seedProblem(form, seed).isEmpty ? seed : ""
        return next
    }

    /// Applies one edited parameter and re-normalizes around it.
    static func edit(_ state: StudioSnapshot, _ draft: Draft, field name: String, to value: FormValue) -> Draft {
        var next = draft
        guard let form = state.forms[draft.model] else { return draft }
        if form.parameterObject {
            var values = draft.params ?? [:]
            values[name] = value
            next.params = form.normalized(values, edited: name)
            return normalize(state, next)
        }
        switch name {
        case "ratio": next.ratio = value.description
        case "quality": next.quality = value.description
        case "seconds": next.seconds = value.description
        case "resolution": next.resolution = value.description
        case "image_quality": next.imageQuality = value.description
        case "sampling_steps":
            if let steps = value.number { next.samplingSteps = Int(steps); next.fastMode = Int(steps) == form.fastSteps }
        default: break
        }
        var values = next.legacyValues
        values[name] = value
        let normalized = form.normalized(values, edited: name)
        next.ratio = normalized["ratio"]?.description ?? next.ratio
        next.quality = normalized["quality"]?.description ?? next.quality
        next.seconds = normalized["seconds"]?.description ?? next.seconds
        next.resolution = normalized["resolution"]?.description ?? next.resolution
        next.imageQuality = normalized["image_quality"]?.description ?? next.imageQuality
        return normalize(state, next)
    }

    /// The current value of a parameter field, for display.
    static func value(_ state: StudioSnapshot, _ draft: Draft, field name: String) -> FormValue? {
        if state.forms[draft.model]?.parameterObject == true { return draft.params?[name] }
        switch name {
        case "sampling_steps": return .number(Double(draft.fastMode ? (state.forms[draft.model]?.fastSteps ?? draft.samplingSteps) : draft.samplingSteps))
        case "seed": return draft.seed.isEmpty ? nil : Double(draft.seed).map(FormValue.number)
        default: return draft.legacyValues[name]
        }
    }

    static func seedProblem(_ form: ModelForm?, _ raw: String) -> String {
        let value = raw.trimmingCharacters(in: .whitespaces)
        guard !value.isEmpty else { return "" }
        guard value.allSatisfy(\.isASCII), value.allSatisfy(\.isNumber), let parsed = Double(value) else {
            return "请输入有效的非负整数"
        }
        let field = form?.field("seed")
        let minimum = field?.minimum ?? 0
        if let maximum = field?.maximum, parsed < minimum || parsed > maximum {
            return "随机种子需为 \(JSON.format(minimum))–\(JSON.format(maximum)) 之间的整数"
        }
        return parsed < minimum ? "随机种子需为不小于 \(JSON.format(minimum)) 的整数" : ""
    }

    /// First and last frames must share an aspect ratio (within 3.5 %).
    static func framesDiffer(_ state: StudioSnapshot, _ first: String, _ last: String) -> Bool {
        guard let (w1, h1) = state.imageSize(first), let (w2, h2) = state.imageSize(last) else { return false }
        return abs(log((Double(w1) / Double(h1)) / (Double(w2) / Double(h2)))) > 0.035
    }

    static func isPriced(_ state: StudioSnapshot, _ draft: Draft) -> Bool {
        state.isAvailable(draft.model) && (state.isPublished(draft.model) || legacyPrice(state, draft) != nil)
    }

    static func legacyPrice(_ state: StudioSnapshot, _ draft: Draft) -> Decimal? {
        guard let form = state.forms[draft.model] else { return nil }
        let values = form.parameterObject ? (draft.params ?? [:]) : draft.legacyValues
        guard let tier = form.tier(for: values) else { return nil }
        return state.pricing.items["\(draft.model)|\(tier)"]
    }

    static func price(_ state: StudioSnapshot, _ draft: Draft, quote: MediaQuote?) -> PriceState {
        let available = state.credits.available
        if state.isPublished(draft.model) {
            guard let quote else { return PriceState(kind: .estimating, allowed: false, available: available) }
            return PriceState(kind: .price(quote.maxCharge, maximum: true), allowed: available >= quote.maxCharge, available: available)
        }
        guard let amount = legacyPrice(state, draft) else {
            return PriceState(kind: .unpriced, allowed: false, available: available)
        }
        return PriceState(kind: .price(amount, maximum: false), allowed: available >= amount, available: available)
    }

    /// What stops the draft from being generated, or an empty string.
    static func problem(_ state: StudioSnapshot, _ draft: Draft) -> String {
        let model = draft.model
        let form = state.forms[model]
        if let form, form.parameterObject {
            let issue = form.problem(draft.params ?? [:])
            if !issue.isEmpty { return issue }
        }
        if let flow = state.flowSpec(model) {
            if let minimum = flow.minRefs, draft.refs.count < minimum { return "请添加至少 \(minimum) 张参考图片" }
            if let maximum = flow.maxRefs, draft.refs.count > maximum {
                return maximum > 0 ? "这个模型最多接收 \(maximum) 张参考图片" : "这个模型不接收参考图片，请移除参考图或选择图生视频模型"
            }
            if flow.mode == "extend", draft.flowSourceJob == nil { return "请选择要续写的来源视频" }
            return ""
        }
        if draft.kind == .audio { return "" }
        guard let form else { return "" }
        let pictures = draft.refs.filter { (state.asset($0)?.mediaKind ?? .image) == .image }.count
        if form.referenceModes.isEmpty {
            if draft.refs.count < form.references.min || draft.refs.count > form.references.max {
                return "这个模型需要 \(form.references.min)–\(form.references.max) 张参考图片"
            }
            return pictures == draft.refs.count ? "" : "这个模型只接收图片，请移除视频和音频参考"
        }
        if draft.usesFrames {
            guard draft.firstFrame != nil else { return "请选择首帧图片" }
            if let first = draft.firstFrame, let last = draft.lastFrame, framesDiffer(state, first, last) {
                return "请使用比例相同的首尾帧图片"
            }
            return ""
        }
        if draft.refs.count > form.references.max { return "最多选择 \(form.references.max) 个参考素材" }
        if let images = form.references.images, pictures > images { return "最多选择 \(images) 个图片参考" }
        return ""
    }

    /// Everything that keeps the generate button off, in the order people should fix it.
    static func blocker(_ state: StudioSnapshot, _ draft: Draft, quote: MediaQuote?, quoteError: String?) -> String? {
        let model = draft.model
        if model.isEmpty || !state.isAvailable(model) { return model.isEmpty ? "暂无可用模型" : "当前模型暂不可用" }
        if state.isPublished(model), let quoteError { return quoteError }
        let issue = problem(state, draft)
        if !issue.isEmpty { return issue }
        if draft.prompt.count > draft.kind.promptLimit {
            return "超出字数限制：\(draft.prompt.count) / \(draft.kind.promptLimit) 字"
        }
        let price = price(state, draft, quote: quote)
        switch price.kind {
        case .estimating: return "正在估价"
        case .unpriced: return (state.forms[model]?.tiers.count ?? 0) > 1 ? "当前规格尚未定价" : "当前模型尚未定价"
        case .price: if !price.allowed { return "当前空间积分不足" }
        }
        if draft.prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return draft.kind == .audio ? "请输入要朗读的文字" : "请输入提示词"
        }
        return nil
    }

    // MARK: - Requests

    static func estimateBody(_ state: StudioSnapshot, _ draft: Draft) -> JSON {
        let model = draft.model
        if state.isPublished(model) {
            return ["kind": .string(draft.kind.rawValue), "model": .string(model),
                    "params": (draft.params ?? [:]).json, "refs": JSON(draft.activeReferences)]
        }
        var body: JSONObject = JSONObject([
            ("kind", .string(draft.kind.rawValue)),
            ("model", .string(model)),
            ("ratio", .string(draft.ratio)),
            ("quality", .number(Double(draft.quality) ?? 480)),
            ("seconds", .number(Double(draft.seconds) ?? 5)),
            ("sampling_steps", .number(Double(draft.usesReferenceMode ? effectiveSteps(state, draft) : 20))),
            ("resolution", .string(draft.resolution)),
            ("image_quality", .string(draft.imageQuality)),
            ("refs", JSON(draft.activeReferences)),
        ])
        if draft.usesReferenceMode { body["h3"] = h3Inputs(draft) }
        if draft.kind == .audio {
            body["text_chars"] = .number(Double(min(300, draft.prompt.count)))
            body["language"] = .string(draft.prompt.unicodeScalars.contains { (0x4E00...0x9FFF).contains($0.value) } ? "zh" : "en")
            body["audio_instruction"] = .string(draft.voiceDescription)
        }
        return .object(body)
    }

    static func h3Inputs(_ draft: Draft) -> JSON {
        let frames = draft.usesFrames
        return ["mode": .string(frames ? "frames" : "reference"),
                "first_frame": frames ? JSON(draft.firstFrame) : nil,
                "last_frame": frames ? JSON(draft.lastFrame) : nil,
                "video_audio": []]
    }

    static func effectiveSteps(_ state: StudioSnapshot, _ draft: Draft) -> Int {
        let form = state.forms[draft.model]
        if let fast = form?.fastSteps, draft.fastMode || draft.samplingSteps == fast { return fast }
        return form?.standardSteps(draft.samplingSteps) ?? 20
    }

    /// The `POST /api/jobs`, `/api/image-jobs` or `/api/audio-jobs` body.
    /// `priceRevision` pins the price list a person confirmed; the server refuses the job when
    /// prices changed since.
    static func request(_ state: StudioSnapshot, _ draft: Draft, quote: MediaQuote?, uid: UUID? = nil,
                        priceRevision: Int? = nil) -> JSON {
        let model = draft.model
        var body = JSONObject([
            ("prompt", .string(draft.prompt)),
            ("parent", JSON(draft.parent)),
            ("uid", .string((uid ?? draft.submitID).uuidString.lowercased())),
            ("price_revision", JSON(priceRevision ?? state.pricing.revision)),
            ("model", .string(model)),
        ])
        if let quote {
            body["price_revision"] = .number(Double(quote.priceRevision))
            body["route_revision"] = .string(quote.routeRevision)
            body["price_revision_id"] = .string(quote.priceRevisionID)
            body["max_charge"] = .string(quote.maxChargeText)
        }
        let seed: JSON = draft.seed.isEmpty ? .null : (Double(draft.seed).map(JSON.number) ?? .null)
        if state.forms[model]?.parameterObject == true {
            body["params"] = (draft.params ?? [:]).json
            if draft.kind != .audio {
                body["refs"] = JSON(draft.activeReferences)
                body["asset_packs"] = []
            }
            return .object(body)
        }
        switch draft.kind {
        case .audio:
            body["seed"] = seed
            body["instruction"] = .string(draft.voiceDescription)
        case .image:
            body["asset_packs"] = []
            body["refs"] = JSON(draft.refs)
            body["ratio"] = .string(draft.ratio)
            body["resolution"] = .string(draft.resolution)
            body["image_quality"] = .string(draft.imageQuality)
        case .video:
            body["seed"] = seed
            body["asset_packs"] = []
            body["refs"] = JSON(draft.activeReferences)
            body["ratio"] = .string(draft.ratio)
            body["quality"] = .number(Double(draft.quality) ?? 480)
            body["seconds"] = .number(Double(draft.seconds) ?? 5)
            body["sampling_steps"] = .number(Double(state.forms[model]?.referenceModes.isEmpty == false ? effectiveSteps(state, draft) : 20))
            body["flow_source_job"] = JSON(state.flowSpec(model)?.mode == "extend" ? draft.flowSourceJob : nil)
            if state.forms[model]?.referenceModes.isEmpty == false { body["h3"] = h3Inputs(draft) }
        }
        return .object(body)
    }

    /// Whether replacing the draft would lose a choice: text, references, or a model or
    /// parameter that differs from a fresh draft.
    static func isMeaningful(_ state: StudioSnapshot, _ draft: Draft) -> Bool {
        if draft.hasContent { return true }
        let fresh = opening(state, kind: draft.kind)
        return draft.kind != .video || draft.model != fresh.model || draft.params != fresh.params
            || draft.legacyValues != fresh.legacyValues || draft.samplingSteps != fresh.samplingSteps
            || draft.fastMode != fresh.fastMode || draft.h3Mode != fresh.h3Mode
    }

    /// A draft that generates `job` again with its original inputs.
    static func repeating(_ state: StudioSnapshot, _ job: Job) -> Draft {
        var draft = Draft()
        draft.kind = job.kind
        draft.choose(job.model)
        draft.prompt = job.prompt
        draft.refs = job.kind == .audio ? [] : job.refs
        draft.parent = job.id
        if let ratio = job.ratio { draft.ratio = ratio }
        if job.kind == .video, let quality = job.quality { draft.quality = String(quality) }
        if job.kind != .image, let seconds = job.seconds { draft.seconds = String(seconds) }
        if job.kind == .image { draft.resolution = job.quality == 2048 ? "2K" : "1K" }
        draft.imageQuality = job.imageQuality ?? "medium"
        draft.voiceDescription = job.instruction ?? ""
        if let steps = job.samplingSteps { draft.samplingSteps = steps }
        draft.params = job.params
        if let seed = job.seed { draft.seed = String(seed) }
        if job.h3Mode == "frames" || (job.h3Mode == nil && job.refs.count == 1 && !(state.forms[job.model]?.referenceModes.isEmpty ?? true)) {
            draft.h3Mode = "frames"
            draft.firstFrame = job.firstFrame ?? job.refs.first
            draft.lastFrame = job.lastFrame
        }
        var normalized = normalize(state, draft)
        if state.isPublished(job.model), let params = job.params { normalized.params = params }
        if state.flowSpec(job.model)?.mode == "extend" { normalized.flowSourceJob = job.flowSourceJob }
        return normalized
    }
}

extension Draft {
    func with(prompt: String) -> Draft {
        var copy = self
        copy.prompt = prompt
        return copy
    }
}
