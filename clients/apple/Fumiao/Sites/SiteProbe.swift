import Foundation

/// Checks a self-hosted address before saving it, using the studio's public
/// `GET /health` (`{"service":"fumiao","ok":true}`). The request carries no
/// cookies and follows no redirects.
enum SiteProbe {
    enum Outcome: Equatable {
        /// The origin answered as a Fumiao instance.
        case fumiao
        /// The origin redirects elsewhere, e.g. to `www.` or from HTTP to HTTPS.
        case moved(WebOrigin)
        /// The origin answered, but not as a Fumiao instance.
        case unrecognised(status: Int?)
        case failed(ConnectionFailure)
    }

    static func check(_ origin: WebOrigin) async -> Outcome {
        guard let url = origin.url("/health") else { return .unrecognised(status: nil) }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 12)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpShouldHandleCookies = false

        let guardian = RedirectGuard()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.waitsForConnectivity = false
        configuration.httpCookieStorage = nil
        configuration.urlCache = nil
        let session = URLSession(configuration: configuration, delegate: guardian, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }

        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse else { return .unrecognised(status: nil) }
            if (300..<400).contains(http.statusCode) {
                if let target = guardian.redirect ?? http.value(forHTTPHeaderField: "Location").flatMap({ URL(string: $0, relativeTo: url) }),
                   let moved = WebOrigin(target.absoluteURL), moved != origin, ConnectionPolicy.permits(moved) {
                    return .moved(moved)
                }
                return .unrecognised(status: http.statusCode)
            }
            guard http.statusCode == 200,
                  let object = try? JSONSerialization.jsonObject(with: data.prefix(16_384)) as? [String: Any],
                  object["service"] as? String == "fumiao"
            else { return .unrecognised(status: http.statusCode) }
            return .fumiao
        } catch {
            return .failed(ConnectionFailure(error: error))
        }
    }

    /// Stops at the first redirect and remembers where it pointed.
    private final class RedirectGuard: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
        private let lock = NSLock()
        private var target: URL?

        var redirect: URL? {
            lock.lock()
            defer { lock.unlock() }
            return target
        }

        func urlSession(
            _ session: URLSession,
            task: URLSessionTask,
            willPerformHTTPRedirection response: HTTPURLResponse,
            newRequest request: URLRequest,
            completionHandler: @escaping (URLRequest?) -> Void
        ) {
            lock.lock()
            target = request.url
            lock.unlock()
            completionHandler(nil)
        }
    }
}
