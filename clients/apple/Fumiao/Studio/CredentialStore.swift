import Foundation
import Security

/// Keeps each site's Studio session token on this device only.
///
/// iPhone and iPad keep it in the Keychain and nowhere else. A Mac build signed with a team
/// uses the data protection keychain too. Only a locally signed Mac build, which has no
/// application identifier and therefore no keychain access group, keeps it in a file that
/// only this app's sandbox container can read.
enum CredentialStore {
    private static let service = "com.nvmes.fumiao.session"

    #if os(macOS)
    /// Whether this build is signed with a team and may use the data protection keychain.
    private static let hasKeychainAccess: Bool = {
        guard let task = SecTaskCreateFromSelf(nil) else { return false }
        return SecTaskCopyValueForEntitlement(task, "com.apple.application-identifier" as CFString, nil) != nil
    }()
    #endif

    static func token(for origin: WebOrigin) -> String? {
        #if os(macOS)
        guard hasKeychainAccess else { return ContainerFile.read(origin) }
        #endif
        var query = baseQuery(origin)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecSuccess, let data = item as? Data { return String(data: data, encoding: .utf8) }
        return nil
    }

    static func save(_ token: String, for origin: WebOrigin) {
        #if os(macOS)
        guard hasKeychainAccess else { return ContainerFile.write(token, for: origin) }
        #endif
        let data = Data(token.utf8)
        var query = baseQuery(origin)
        var status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecItemNotFound {
            query[kSecValueData as String] = data
            query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            status = SecItemAdd(query as CFDictionary, nil)
        }
        _ = status
    }

    static func remove(for origin: WebOrigin) {
        #if os(macOS)
        guard hasKeychainAccess else { return ContainerFile.remove(origin) }
        #endif
        SecItemDelete(baseQuery(origin) as CFDictionary)
    }

    private static func baseQuery(_ origin: WebOrigin) -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: origin.serialized,
        ]
        #if os(macOS)
        query[kSecUseDataProtectionKeychain as String] = true
        #endif
        return query
    }

    #if os(macOS)
    /// For locally signed Mac builds only; see the type documentation.
    private enum ContainerFile {
        private static func url(_ origin: WebOrigin) -> URL? {
            guard let support = try? FileManager.default.url(
                for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            else { return nil }
            let directory = support.appendingPathComponent("Sessions", isDirectory: true)
            try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                                                     attributes: [.posixPermissions: 0o700])
            return directory.appendingPathComponent(DataStoreID.make(for: origin).uuidString, isDirectory: false)
        }

        static func read(_ origin: WebOrigin) -> String? {
            guard let url = url(origin), let data = try? Data(contentsOf: url) else { return nil }
            return String(data: data, encoding: .utf8)
        }

        static func write(_ token: String, for origin: WebOrigin) {
            guard let url = url(origin) else { return }
            try? Data(token.utf8).write(to: url, options: .atomic)
            try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        }

        static func remove(_ origin: WebOrigin) {
            guard let url = url(origin) else { return }
            try? FileManager.default.removeItem(at: url)
        }
    }
    #endif
}
