import Foundation

/// The kinds of media the studio creates.
enum CreationKind: String, CaseIterable, Identifiable, Codable, Sendable {
    case video, image, audio

    var id: String { rawValue }

    var title: String {
        switch self {
        case .video: "视频"
        case .image: "图片"
        case .audio: "语音"
        }
    }

    var symbol: String {
        switch self {
        case .video: "film"
        case .image: "photo"
        case .audio: "waveform"
        }
    }

    var submitPath: String {
        switch self {
        case .video: "/api/jobs"
        case .image: "/api/image-jobs"
        case .audio: "/api/audio-jobs"
        }
    }

    var promptLimit: Int { self == .audio ? 300 : 12_000 }
}

struct Member: Equatable, Sendable {
    let id: Int
    let name: String
    let nickname: String?
    let role: String

    var displayName: String { nickname.flatMap { $0.isEmpty ? nil : $0 } ?? name }
    var isAdmin: Bool { role == "admin" }

    init?(_ json: JSON?) {
        guard let json, let id = json["id"]?.int, let name = json["name"]?.string else { return nil }
        self.id = id
        self.name = name
        nickname = json["nickname"]?.string
        role = json["role"]?.string ?? "member"
    }
}

struct Workspace: Identifiable, Equatable, Hashable, Sendable {
    let id: Int
    let name: String
    let isPersonal: Bool
    let memberCount: Int

    init?(_ json: JSON) {
        guard let id = json["id"]?.int else { return nil }
        self.id = id
        isPersonal = json["kind"]?.string == "personal"
        name = json["name"]?.string ?? (isPersonal ? "个人空间" : "团队空间")
        memberCount = json["member_count"]?.int ?? 0
    }

    var symbol: String { isPersonal ? "person.crop.circle" : "person.3" }
}

/// Credits of the selected workspace. Exact amounts are decimal strings.
struct Credits: Equatable, Sendable {
    var available: Decimal
    var reserved: Decimal

    init(_ json: JSON?) {
        let exact = json?["exact"]
        available = Self.decimal(exact?["available"]) ?? Self.decimal(json?["available"]) ?? 0
        reserved = Self.decimal(exact?["reserved"]) ?? Self.decimal(json?["reserved"]) ?? 0
    }

    static func decimal(_ json: JSON?) -> Decimal? {
        switch json {
        case let .string(text)?: Decimal(string: text, locale: Locale(identifier: "en_US_POSIX"))
        case let .number(value)?: Decimal(string: JSON.format(value), locale: Locale(identifier: "en_US_POSIX"))
        default: nil
        }
    }
}

enum JobStatus: String, Sendable {
    case queued, running, done, failed, cancelled, uncertain

    var isActive: Bool { self == .queued || self == .running || self == .uncertain }
    var title: String {
        switch self {
        case .queued: "排队中"
        case .running: "生成中"
        case .done: "已完成"
        case .failed: "失败"
        case .cancelled: "已取消"
        case .uncertain: "正在核对"
        }
    }
}

struct Job: Identifiable, Equatable, Sendable {
    let id: Int
    let owner: Int
    let kind: CreationKind
    let model: String
    let prompt: String
    let status: JobStatus
    let result: String?
    let results: [String]
    let resultMime: String?
    let refs: [String]
    let seconds: Int?
    let ratio: String?
    let quality: Int?
    let imageQuality: String?
    let samplingSteps: Int?
    let seed: Int?
    let params: FormValues?
    let instruction: String?
    let width: Int?
    let height: Int?
    let created: Date
    let note: String
    let author: String
    let ahead: Int?
    let etaMedian: Double?
    let elapsed: Double?
    /// Multi-reference video inputs: `reference` or `frames` with first and last frame.
    let h3Mode: String?
    let firstFrame: String?
    let lastFrame: String?
    let flowSourceJob: Int?

    init?(_ json: JSON) {
        guard let id = json["id"]?.int else { return nil }
        self.id = id
        owner = json["owner"]?.int ?? 0
        kind = CreationKind(rawValue: json["kind"]?.string ?? "video") ?? .video
        model = json["model"]?.string ?? ""
        prompt = json["prompt"]?.string ?? ""
        status = JobStatus(rawValue: json["status"]?.string ?? "") ?? .uncertain
        result = json["result"]?.string
        let list = json["results"]?.strings ?? []
        results = list.isEmpty ? (json["result"]?.string.map { [$0] } ?? []) : list
        resultMime = json["result_mime"]?.string
        refs = json["refs"]?.strings ?? []
        seconds = json["seconds"]?.int
        ratio = json["ratio"]?.string
        quality = json["quality"]?.int
        imageQuality = json["image_quality"]?.string
        samplingSteps = json["sampling_steps"]?.int
        seed = json["seed"]?.int
        params = json["params"]?.object.map(FormValues.init)
        instruction = json["audio_settings"]?["instruction"]?.string
        width = json["width"]?.int ?? json["actual"]?["width"]?.int
        height = json["height"]?.int ?? json["actual"]?["height"]?.int
        created = Date(timeIntervalSince1970: json["created"]?.double ?? 0)
        note = json["note"]?.string ?? ""
        author = json["author"]?.string ?? ""
        ahead = json["ahead"]?.int
        etaMedian = json["eta"]?["median"]?.double ?? json["timing"]?["prediction"]?["median"]?.double
        elapsed = json["timing"]?["elapsed"]?.double ?? json["eta"]?["elapsed"]?.double
        let h3 = json["h3_inputs"]
        h3Mode = h3?["mode"]?.string
        firstFrame = h3?["first_frame"]?.string
        lastFrame = h3?["last_frame"]?.string
        flowSourceJob = json["actual"]?["flow_source_job"]?.int
    }

    /// The key the favorites and library APIs use for this job.
    var libraryKey: String { "job:\(id)" }

    var isVideo: Bool { kind == .video || (resultMime?.hasPrefix("video/") ?? false) }
    var aspect: Double? {
        guard let width, let height, width > 0, height > 0 else { return nil }
        return Double(width) / Double(height)
    }
}

struct Asset: Identifiable, Equatable, Sendable {
    let id: String
    let owner: Int
    let kind: String
    let mime: String
    let name: String
    let width: Int
    let height: Int
    let seconds: Double
    let created: Date?

    init?(_ json: JSON) {
        guard let id = json["id"]?.string else { return nil }
        self.id = id
        owner = json["owner"]?.int ?? 0
        kind = json["kind"]?.string ?? "ref"
        mime = json["mime"]?.string ?? ""
        name = json["name"]?.string ?? ""
        width = json["w"]?.int ?? 0
        height = json["h"]?.int ?? 0
        seconds = json["seconds"]?.double ?? 0
        created = json["created"]?.double.map(Date.init(timeIntervalSince1970:))
    }

    /// The key the favorites and library APIs use for this upload.
    var libraryKey: String { "asset:\(id)" }

    var mediaKind: CreationKind {
        if kind == "ref_video" || mime.hasPrefix("video/") { return .video }
        if kind == "ref_audio" || mime.hasPrefix("audio/") { return .audio }
        return .image
    }
}

struct CatalogEntry: Equatable, Sendable {
    let provider: String?
    let label: String
    let mode: String?
    let ratio: String?
    let resolution: String?
    let seconds: Int?
    let minRefs: Int?
    let maxRefs: Int?
    let hidden: Bool
    let familyLabel: String?

    init(_ json: JSON) {
        provider = json["provider"]?.string
        label = json["label"]?.string ?? ""
        mode = json["mode"]?.string
        ratio = json["ratio"]?.string
        resolution = json["resolution"]?.string
        seconds = json["seconds"]?.int
        minRefs = json["min_refs"]?.int
        maxRefs = json["max_refs"]?.int
        hidden = json["hidden"]?.bool ?? false
        familyLabel = json["family_label"]?.string
    }
}

struct PriceItem: Equatable, Sendable {
    let key: String
    let amount: Decimal?
}

struct Pricing: Equatable, Sendable {
    let revision: Int?
    let items: [String: Decimal]
    let published: Set<String>

    init(_ json: JSON?) {
        revision = json?["revision"]?.int
        var items: [String: Decimal] = [:]
        for item in json?["items"]?.array ?? [] {
            guard let key = item["key"]?.string, let amount = Credits.decimal(item["amount"]) else { continue }
            items[key] = amount
        }
        self.items = items
        published = Set((json?["published"]?.array ?? []).compactMap { entry in
            entry["price"]?["kind"]?.string == "chat" ? nil : entry["model"]?.string
        })
    }
}

/// One model the composer offers, in menu order.
struct ModelChoice: Identifiable, Equatable, Hashable, Sendable {
    let id: String
    let label: String
}

/// `/api/state` for one workspace, reduced to what the native studio uses.
struct StudioSnapshot: Equatable, Sendable {
    let me: Member
    let workspaces: [Workspace]
    let workspaceID: Int
    let jobs: [Job]
    let assets: [Asset]
    var favorites: Set<String>
    let videoModels: [ModelChoice]
    let imageModels: [ModelChoice]
    let audioModels: [ModelChoice]
    let defaultImageModel: String
    let imagesEnabled: Bool
    let imagesConfigured: Bool
    let flowConfigured: Bool
    let access: [String: Bool]
    let catalog: [String: CatalogEntry]
    let forms: [String: ModelForm]
    let pricing: Pricing
    let credits: Credits
    let ratios: [String]

    init?(_ json: JSON) {
        guard let me = Member(json["me"]), let workspaceID = json["workspace_id"]?.int else { return nil }
        self.me = me
        self.workspaceID = workspaceID
        workspaces = (json["workspaces"]?.array ?? []).compactMap(Workspace.init)
        jobs = (json["jobs"]?.array ?? []).compactMap(Job.init)
        assets = (json["assets"]?.array ?? []).compactMap(Asset.init)
        favorites = Set(json["favorites"]?.strings ?? [])
        func choices(_ value: JSON?) -> [ModelChoice] {
            value?.object?.entries.map { ModelChoice(id: $0.key, label: $0.value.string ?? $0.key) } ?? []
        }
        videoModels = choices(json["video_models"])
        audioModels = choices(json["audio_models"])
        let images = json["images"]
        imageModels = choices(images?["models"])
        defaultImageModel = images?["default_model"]?.string ?? "gpt-image-2.6-sunburst"
        imagesEnabled = images?["enabled"]?.bool ?? false
        imagesConfigured = images?["configured"]?.bool ?? false
        flowConfigured = json["flow"]?["configured"]?.bool ?? false
        let accessSource = json["model_access"]?.object ?? json["model_policy"]?["enabled"]?.object ?? JSONObject()
        access = accessSource.entries.reduce(into: [:]) { $0[$1.key] = $1.value.bool ?? false }
        catalog = (json["model_catalog"]?.object?.entries ?? []).reduce(into: [:]) { $0[$1.key] = CatalogEntry($1.value) }
        forms = (json["model_forms"]?.object?.entries ?? []).reduce(into: [:]) { result, entry in
            if let form = ModelForm(entry.value) { result[entry.key] = form }
        }
        pricing = Pricing(json["pricing"])
        credits = Credits(json["credits"])
        ratios = json["ratios"]?.strings ?? ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]
    }

    var workspace: Workspace? { workspaces.first { $0.id == workspaceID } }

    func models(for kind: CreationKind) -> [ModelChoice] {
        switch kind {
        case .video: videoModels
        case .image: imageModels
        case .audio: audioModels
        }
    }

    func label(for model: String) -> String {
        for kind in CreationKind.allCases {
            if let choice = models(for: kind).first(where: { $0.id == model }) { return choice.label }
        }
        return catalog[model]?.label.nonEmpty ?? model
    }

    func isAvailable(_ model: String) -> Bool {
        guard !model.isEmpty, access[model] == true else { return false }
        if ["gpt-image-2.6-sunburst", "muse-image"].contains(model), !imagesEnabled { return false }
        if catalog[model]?.provider == "flow" { return flowConfigured }
        return model != "gpt-image-2.6-sunburst" || imagesConfigured
    }

    func isPublished(_ model: String) -> Bool { pricing.published.contains(model) }

    func flowSpec(_ model: String) -> CatalogEntry? {
        guard let entry = catalog[model], entry.provider == "flow" else { return nil }
        return entry
    }

    /// Models of a kind in menu order, the default first, that people can use now.
    func openingModels(for kind: CreationKind) -> [String] {
        let preferred: String
        switch kind {
        case .video: preferred = Draft.defaultVideoModel
        case .image: preferred = defaultImageModel
        case .audio: preferred = Draft.defaultAudioModel
        }
        let listed = models(for: kind).map(\.id)
        var seen: Set<String> = []
        return ([preferred] + listed).filter { id in
            listed.contains(id) && catalog[id]?.hidden != true && isAvailable(id) && seen.insert(id).inserted
        }
    }

    func asset(_ id: String) -> Asset? { assets.first { $0.id == id } }
    func job(_ id: Int) -> Job? { jobs.first { $0.id == id } }

    /// A reference may be an upload or the result of an earlier job in this workspace.
    func hasReference(_ id: String) -> Bool {
        asset(id) != nil || jobs.contains { $0.result == id }
    }

    /// The image behind a reference id: an upload, or an image result used as a reference.
    func imageSize(_ id: String) -> (Int, Int)? {
        if let asset = asset(id), asset.width > 0, asset.height > 0 { return (asset.width, asset.height) }
        if let job = jobs.first(where: { $0.result == id }), let width = job.width, let height = job.height { return (width, height) }
        return nil
    }

    /// Only the owner or an admin may withdraw a job, and only while it waits in the queue.
    func canWithdraw(_ job: Job) -> Bool {
        job.status == .queued && (me.isAdmin || job.owner == me.id)
    }
}

extension String {
    var nonEmpty: String? { isEmpty ? nil : self }
}
