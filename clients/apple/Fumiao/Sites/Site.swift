import CryptoKit
import Foundation

/// A Fumiao instance the app can open. Each site keeps its own WebKit data store, so
/// sessions, caches and drafts never mix between instances.
struct Site: Identifiable, Hashable {
    let origin: WebOrigin
    /// The production site that ships with the app. It cannot be removed.
    let isBuiltIn: Bool

    var id: String { origin.serialized }
    var name: String { origin.displayName }
    var entryURL: URL { origin.url(StudioRoute.entryPath) ?? origin.url }
    var dataStoreID: UUID { DataStoreID.make(for: origin) }
}

/// Which origins the app may connect to.
///
/// Release builds only connect over HTTPS. Debug builds additionally accept an
/// explicit `http://` loopback origin for local development.
enum ConnectionPolicy {
    static var allowsLoopbackHTTP: Bool {
        #if DEBUG
        true
        #else
        false
        #endif
    }

    static func permits(_ origin: WebOrigin) -> Bool {
        if origin.scheme == "https" { return true }
        return allowsLoopbackHTTP && origin.scheme == "http" && origin.isLoopback
    }

    /// Downloads may follow redirects to object storage (signed URLs), but never
    /// downgrade to plain HTTP outside debug loopback.
    static func permitsTransfer(to url: URL) -> Bool {
        guard let origin = WebOrigin(url) else { return false }
        return permits(origin)
    }
}

/// Parses what someone types into "add a self-hosted site".
enum SiteAddress {
    enum Problem: Error, Equatable {
        case empty, malformed, unsupportedScheme, credentials, insecure

        var message: String {
            switch self {
            case .empty:
                "请输入站点地址。"
            case .malformed:
                "地址格式不正确，例如 studio.example.com。"
            case .unsupportedScheme:
                "地址需要以 https:// 开头。"
            case .credentials:
                "地址里不能包含用户名或密码。"
            case .insecure:
                ConnectionPolicy.allowsLoopbackHTTP
                    ? "仅支持 HTTPS。调试版本可以显式输入本机地址，例如 http://localhost:3000。"
                    : "为保护账号和私有媒体，仅支持 HTTPS 站点。"
            }
        }
    }

    /// Accepts `example.com`, `example.com:8443`, `https://example.com/studio`.
    /// A missing scheme means HTTPS; plain HTTP must be typed explicitly.
    static func parse(_ raw: String) -> Result<WebOrigin, Problem> {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return .failure(.empty) }
        guard text.count <= 2048,
              !text.unicodeScalars.contains(where: { CharacterSet.whitespacesAndNewlines.contains($0) || CharacterSet.controlCharacters.contains($0) })
        else { return .failure(.malformed) }

        let candidate: String
        if let range = text.range(of: "://") {
            let scheme = text[..<range.lowerBound].lowercased()
            guard scheme == "https" || scheme == "http" else { return .failure(.unsupportedScheme) }
            candidate = text
        } else if text.hasPrefix("[") {
            // A bare IPv6 literal such as `[::1]:3000`.
            candidate = "https://" + text
        } else if let colon = text.firstIndex(of: ":") {
            // `host:port/...` is a host; `mailto:…`, `javascript:…` and other schemes are not.
            let rest = text[text.index(after: colon)...]
            let digits = rest.prefix(while: \.isNumber)
            let isPort = !digits.isEmpty && (digits.endIndex == rest.endIndex || rest[digits.endIndex] == "/")
            guard isPort else { return .failure(.unsupportedScheme) }
            candidate = "https://" + text
        } else {
            candidate = "https://" + text
        }

        guard let components = URLComponents(string: candidate) else { return .failure(.malformed) }
        guard components.user == nil, components.password == nil else { return .failure(.credentials) }
        guard let url = components.url, let origin = WebOrigin(url) else { return .failure(.malformed) }
        guard origin.host.contains(".") || origin.host.contains(":") || origin.isLoopback else {
            return .failure(.malformed)
        }
        guard ConnectionPolicy.permits(origin) else { return .failure(.insecure) }
        return .success(origin)
    }

    /// Reads a configured value (Info.plist, defaults, launch argument). Configured
    /// values must still satisfy the connection policy.
    static func configured(_ value: String?) -> WebOrigin? {
        guard let value, let url = URL(string: value.trimmingCharacters(in: .whitespacesAndNewlines)),
              let origin = WebOrigin(url), ConnectionPolicy.permits(origin)
        else { return nil }
        return origin
    }
}

/// Paths the studio serves as pages, and what is worth restoring on next launch.
enum StudioRoute {
    static let entryPath = "/studio"

    private static let canvasProject = try! NSRegularExpression(pattern: "^/canvas/[a-f0-9]{32}$")
    /// Query parameters that describe where someone was, not a one-off action.
    private static let restorableParameters: Set<String> = ["workspace", "studio_ui", "page", "view"]

    static func isCanvasEditor(_ url: URL) -> Bool {
        let path = url.path
        return canvasProject.firstMatch(in: path, range: NSRange(path.startIndex..., in: path)) != nil
    }

    /// Top-level studio pages: home, studio (auth or workbench), canvas list and editor.
    static func isAppPage(_ url: URL) -> Bool {
        let path = url.path.isEmpty ? "/" : url.path
        return path == "/" || path == entryPath || path == "/canvas" || isCanvasEditor(url)
    }

    static func isPaymentReturn(_ url: URL) -> Bool {
        url.path == "/payments/return"
    }

    /// `path?query` to reopen next time, or `nil` to start at `/studio`.
    static func restorablePage(for url: URL, on origin: WebOrigin) -> String? {
        guard origin.contains(url),
              url.path == entryPath || url.path == "/canvas" || isCanvasEditor(url),
              var components = URLComponents(url: url, resolvingAgainstBaseURL: false)
        else { return nil }
        let items = (components.queryItems ?? []).filter { item in
            guard restorableParameters.contains(item.name), let value = item.value, !value.isEmpty, value.count <= 64 else {
                return false
            }
            switch item.name {
            case "workspace": return value.allSatisfy(\.isNumber)
            case "view": return value == "archived"
            default: return value.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
            }
        }
        components.queryItems = items.isEmpty ? nil : items
        components.fragment = nil
        guard let path = components.percentEncodedPath.isEmpty ? nil : components.percentEncodedPath else { return nil }
        if let query = components.percentEncodedQuery, !query.isEmpty {
            return path + "?" + query
        }
        return path
    }
}

/// Stable WebKit data store identifiers derived from the origin, so a site keeps
/// its session across launches without a separate mapping table.
enum DataStoreID {
    static func make(for origin: WebOrigin) -> UUID {
        let digest = SHA256.hash(data: Data("fumiao.site.v1|\(origin.serialized)".utf8))
        var bytes = Array(digest.prefix(16))
        bytes[6] = (bytes[6] & 0x0F) | 0x50 // name-based UUID
        bytes[8] = (bytes[8] & 0x3F) | 0x80 // RFC 4122 variant
        return UUID(uuid: (bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
                           bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]))
    }
}
