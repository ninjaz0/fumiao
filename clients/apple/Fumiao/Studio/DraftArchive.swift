import Foundation

/// Keeps one draft per site, account and workspace on this device, so a draft survives
/// relaunches, window changes and workspace switches without mixing between them.
///
/// Every edit is written at once, atomically: a draft typed just before the app is closed
/// or killed is still there on the next launch.
enum DraftArchive {
    private static let prefix = "FumiaoDraft."
    /// Suffix of the one-step backup kept when a history version replaces the draft.
    static let backupSuffix = ".backup"

    static func key(site: Site, user: Int, workspace: Int) -> String {
        prefix + DataStoreID.make(for: site.origin).uuidString + ".\(user).\(workspace)"
    }

    private static var directory: URL? {
        guard let support = try? FileManager.default.url(
            for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        else { return nil }
        let directory = support.appendingPathComponent("Drafts", isDirectory: true)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                                                 attributes: [.posixPermissions: 0o700])
        return directory
    }

    private static func file(_ key: String) -> URL? {
        directory?.appendingPathComponent(key + ".json", isDirectory: false)
    }

    static func load(_ key: String) -> Draft? {
        guard let url = file(key) else { return nil }
        if !FileManager.default.fileExists(atPath: url.path), let earlier = UserDefaults.standard.string(forKey: key) {
            // Earlier builds kept drafts in user defaults: move them over without loss.
            if (try? Data(earlier.utf8).write(to: url, options: .atomic)) != nil {
                UserDefaults.standard.removeObject(forKey: key)
            }
        }
        guard let data = try? Data(contentsOf: url), let json = try? JSON.parse(data) else {
            return nil
        }
        var draft = Draft()
        draft.kind = CreationKind(rawValue: json["kind"]?.string ?? "") ?? .video
        draft.videoModel = json["videoModel"]?.string ?? draft.videoModel
        draft.imageModel = json["imageModel"]?.string ?? draft.imageModel
        draft.audioModel = json["audioModel"]?.string ?? draft.audioModel
        draft.prompt = json["prompt"]?.string ?? ""
        draft.voiceDescription = json["voiceDescription"]?.string ?? ""
        draft.ratio = json["ratio"]?.string ?? draft.ratio
        draft.quality = json["quality"]?.string ?? draft.quality
        draft.seconds = json["seconds"]?.string ?? draft.seconds
        draft.samplingSteps = json["samplingSteps"]?.int ?? draft.samplingSteps
        draft.fastMode = json["fastMode"]?.bool ?? false
        draft.seed = json["seed"]?.string ?? ""
        draft.imageQuality = json["imageQuality"]?.string ?? draft.imageQuality
        draft.resolution = json["resolution"]?.string ?? draft.resolution
        draft.params = json["params"]?.object.map(FormValues.init)
        draft.refs = json["refs"]?.strings ?? []
        draft.h3Mode = json["h3Mode"]?.string ?? "reference"
        draft.firstFrame = json["firstFrame"]?.string
        draft.lastFrame = json["lastFrame"]?.string
        draft.flowSourceJob = json["flowSourceJob"]?.int
        draft.parent = json["parent"]?.int
        if let id = json["submitID"]?.string.flatMap(UUID.init(uuidString:)) { draft.submitID = id }
        return draft
    }

    static func save(_ draft: Draft, key: String) {
        let json: JSON = .object(JSONObject([
            ("kind", .string(draft.kind.rawValue)),
            ("videoModel", .string(draft.videoModel)),
            ("imageModel", .string(draft.imageModel)),
            ("audioModel", .string(draft.audioModel)),
            ("prompt", .string(draft.prompt)),
            ("voiceDescription", .string(draft.voiceDescription)),
            ("ratio", .string(draft.ratio)),
            ("quality", .string(draft.quality)),
            ("seconds", .string(draft.seconds)),
            ("samplingSteps", .number(Double(draft.samplingSteps))),
            ("fastMode", .bool(draft.fastMode)),
            ("seed", .string(draft.seed)),
            ("imageQuality", .string(draft.imageQuality)),
            ("resolution", .string(draft.resolution)),
            ("params", draft.params?.json ?? .null),
            ("refs", JSON(draft.refs)),
            ("h3Mode", .string(draft.h3Mode)),
            ("firstFrame", JSON(draft.firstFrame)),
            ("lastFrame", JSON(draft.lastFrame)),
            ("flowSourceJob", JSON(draft.flowSourceJob)),
            ("parent", JSON(draft.parent)),
            ("submitID", .string(draft.submitID.uuidString)),
        ]))
        guard let url = file(key) else { return }
        #if os(iOS)
        try? json.data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try? json.data.write(to: url, options: .atomic)
        #endif
    }

    static func remove(_ key: String) {
        guard let url = file(key) else { return }
        try? FileManager.default.removeItem(at: url)
    }

    /// Forgets every draft of a site, e.g. when the site is removed.
    static func removeAll(site: Site) {
        guard let directory else { return }
        let marker = prefix + DataStoreID.make(for: site.origin).uuidString + "."
        let files = (try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []
        for name in files where name.hasPrefix(marker) {
            try? FileManager.default.removeItem(at: directory.appendingPathComponent(name))
        }
    }
}
