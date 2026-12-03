import Foundation

/// Generating a job again keeps one `uid` per site, account, workspace, job and request until
/// the server confirms the new job, across relaunches. A response lost to the network or a
/// killed app is then sent again with the same `uid`, and the server returns the job it
/// already created instead of charging twice.
enum RetryLedger {
    private struct Entry {
        let uid: UUID
        let fingerprint: String
    }

    private static func file(site: Site, user: Int, workspace: Int) -> URL? {
        guard let support = try? FileManager.default.url(
            for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        else { return nil }
        let directory = support.appendingPathComponent("Retries", isDirectory: true)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                                                 attributes: [.posixPermissions: 0o700])
        let name = DataStoreID.make(for: site.origin).uuidString + ".\(user).\(workspace).json"
        return directory.appendingPathComponent(name, isDirectory: false)
    }

    private static func read(_ url: URL) -> [String: Entry] {
        guard let data = try? Data(contentsOf: url), let object = (try? JSON.parse(data))?.object else { return [:] }
        return object.entries.reduce(into: [:]) { result, entry in
            if let text = entry.value["uid"]?.string, let uid = UUID(uuidString: text),
               let fingerprint = entry.value["fingerprint"]?.string {
                result[entry.key] = Entry(uid: uid, fingerprint: fingerprint)
            }
        }
    }

    private static func write(_ entries: [String: Entry], to url: URL) {
        let json: JSON = .object(JSONObject(entries.keys.sorted().map { key in
            (key, ["uid": .string(entries[key]!.uid.uuidString), "fingerprint": .string(entries[key]!.fingerprint)])
        }))
        try? json.data.write(to: url, options: .atomic)
    }

    /// What a retry sends apart from its `uid` and the price it was quoted at.
    static func fingerprint(_ body: JSON) -> String {
        guard var object = body.object else { return body.encoded }
        for key in ["uid", "price_revision", "route_revision", "price_revision_id", "max_charge"] { object[key] = nil }
        return JSON.object(object).encoded
    }

    static func uid(site: Site, user: Int, workspace: Int, job: Int, fingerprint: String) -> UUID {
        guard let url = file(site: site, user: user, workspace: workspace) else { return UUID() }
        var entries = read(url)
        if let entry = entries[String(job)], entry.fingerprint == fingerprint { return entry.uid }
        let uid = UUID()
        entries[String(job)] = Entry(uid: uid, fingerprint: fingerprint)
        write(entries, to: url)
        return uid
    }

    /// The server accepted the retry; generating it again is a new submission.
    static func settle(site: Site, user: Int, workspace: Int, job: Int) {
        guard let url = file(site: site, user: user, workspace: workspace) else { return }
        var entries = read(url)
        guard entries.removeValue(forKey: String(job)) != nil else { return }
        write(entries, to: url)
    }
}
