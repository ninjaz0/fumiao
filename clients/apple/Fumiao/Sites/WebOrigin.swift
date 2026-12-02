import Foundation

/// A web origin (scheme, host, port): the unit of trust for a studio site.
///
/// Only `http` and `https` origins exist here. Hosts are lowercased, IPv6 hosts are
/// stored without brackets, and default ports are omitted, so two spellings of the
/// same origin compare equal.
struct WebOrigin: Hashable, Sendable, CustomStringConvertible {
    let scheme: String
    let host: String
    let port: Int?

    init?(_ url: URL) {
        guard let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let rawHost = url.host, !rawHost.isEmpty
        else { return nil }
        var host = rawHost.lowercased()
        if host.hasPrefix("["), host.hasSuffix("]") {
            host = String(host.dropFirst().dropLast())
        }
        guard !host.isEmpty, !host.contains(where: { $0.isWhitespace || $0 == "/" || $0 == "@" }) else {
            return nil
        }
        let defaultPort = scheme == "https" ? 443 : 80
        if let port = url.port {
            guard (1...65535).contains(port) else { return nil }
            self.port = port == defaultPort ? nil : port
        } else {
            self.port = nil
        }
        self.scheme = scheme
        self.host = host
    }

    /// The origin that created a `blob:` URL, e.g. `blob:https://example.com/<uuid>`.
    init?(blobURL url: URL) {
        guard url.scheme?.lowercased() == "blob" else { return nil }
        let inner = url.absoluteString.dropFirst("blob:".count)
        guard let innerURL = URL(string: String(inner)) else { return nil }
        self.init(innerURL)
    }

    var serialized: String {
        "\(scheme)://\(authority)"
    }

    /// Host and non-default port, with IPv6 brackets.
    var authority: String {
        let bracketed = host.contains(":") ? "[\(host)]" : host
        return port.map { "\(bracketed):\($0)" } ?? bracketed
    }

    /// What people recognise: the host, plus a port when it is not the default.
    var displayName: String { authority }

    var url: URL {
        // `serialized` is assembled from validated parts.
        URL(string: serialized)!
    }

    var isSecure: Bool { scheme == "https" }

    /// Loopback hosts: `localhost`, `*.localhost`, `127.0.0.0/8` and `::1`.
    var isLoopback: Bool {
        if host == "localhost" || host.hasSuffix(".localhost") || host == "::1" { return true }
        let octets = host.split(separator: ".", omittingEmptySubsequences: false)
        return octets.count == 4 && octets.first == "127" && octets.allSatisfy { UInt8($0) != nil }
    }

    /// An absolute URL on this origin. `pathAndQuery` must start with `/`.
    func url(_ pathAndQuery: String) -> URL? {
        guard pathAndQuery.hasPrefix("/"), !pathAndQuery.hasPrefix("//") else { return nil }
        guard let url = URL(string: serialized + pathAndQuery), WebOrigin(url) == self else { return nil }
        return url
    }

    func contains(_ url: URL) -> Bool {
        WebOrigin(url) == self
    }

    var description: String { serialized }
}

extension WebOrigin: Codable {
    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let text = try container.decode(String.self)
        guard let url = URL(string: text), let origin = WebOrigin(url) else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Not a web origin")
        }
        self = origin
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(serialized)
    }
}
