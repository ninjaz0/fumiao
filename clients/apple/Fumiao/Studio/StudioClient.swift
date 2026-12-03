import Foundation

/// What went wrong talking to a site, phrased for people.
struct StudioError: LocalizedError, Equatable {
    enum Kind: Equatable {
        /// The session is missing or expired.
        case signedOut
        /// The server refused the request; `status` and `code` come from the response.
        case rejected
        /// The price or another revision changed since the request was prepared.
        case conflict
        case connection(ConnectionFailure)
        /// The server answered with something the app does not understand.
        case unexpected
    }

    var kind: Kind
    var message: String
    var status: Int?
    var code: String?

    var errorDescription: String? { message }

    static func connection(_ error: Error) -> StudioError {
        let failure = ConnectionFailure(error: error)
        return StudioError(kind: .connection(failure), message: failure.bannerTitle + "。" + failure.message(host: ""))
    }
}

/// Talks to one Fumiao site.
///
/// The session cookie is attached by the client itself, only to requests for the site's own
/// origin. Cookie storage, URL caching and automatic cookies are off, and any redirect that
/// leaves the origin drops the session and workspace headers — so credentials never follow
/// a signed media URL, a payment gateway or any other third party.
final class StudioClient: NSObject, @unchecked Sendable {
    static let sessionCookie = "fm_session"

    let origin: WebOrigin
    private let session: URLSession
    private let lock = NSLock()
    private var storedToken: String?

    init(origin: WebOrigin, token: String?) {
        self.origin = origin
        storedToken = token
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 30
        configuration.waitsForConnectivity = false
        configuration.httpAdditionalHeaders = ["User-Agent": Self.userAgent]
        session = URLSession(configuration: configuration)
        super.init()
    }

    deinit {
        session.invalidateAndCancel()
    }

    static let userAgent: String = {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0"
        #if os(macOS)
        return "Fumiao/\(version) (Macintosh)"
        #else
        return "Fumiao/\(version) (iOS)"
        #endif
    }()

    var token: String? {
        lock.lock()
        defer { lock.unlock() }
        return storedToken
    }

    var isSignedIn: Bool { token != nil }

    private func setToken(_ value: String?) {
        lock.lock()
        let previous = storedToken
        storedToken = value
        lock.unlock()
        if let value {
            CredentialStore.save(value, for: origin)
        } else if let previous, CredentialStore.token(for: origin) == previous {
            // A late 401 for an old session must not sign out an account added since.
            CredentialStore.remove(for: origin)
        }
    }

    /// A request for this site with the session attached. Only the site's exact origin
    /// (scheme, host and port) ever receives the cookie.
    func authorizedRequest(_ path: String, timeout: TimeInterval = 60) -> URLRequest? {
        guard let url = url(path) else { return nil }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        authorize(&request)
        return request
    }

    func url(_ pathAndQuery: String) -> URL? {
        origin.url(pathAndQuery)
    }

    // MARK: - Requests

    struct Response {
        let json: JSON
        let http: HTTPURLResponse
    }

    @discardableResult
    func send(_ method: String, _ path: String, workspace: Int? = nil, json body: JSON? = nil,
              rawBody: Data? = nil, contentType: String? = nil, headers: [String: String] = [:],
              timeout: TimeInterval = 30) async throws -> Response {
        guard let url = url(path) else {
            throw StudioError(kind: .unexpected, message: "请求地址无效")
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let workspace { request.setValue(String(workspace), forHTTPHeaderField: "X-Workspace-Id") }
        if let body {
            request.httpBody = body.data
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        } else if let rawBody {
            request.httpBody = rawBody
            request.setValue(contentType ?? "application/octet-stream", forHTTPHeaderField: "Content-Type")
        }
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        authorize(&request)

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request, delegate: SameOriginRedirects(origin: origin))
        } catch {
            throw StudioError.connection(error)
        }
        guard let http = response as? HTTPURLResponse else {
            throw StudioError(kind: .unexpected, message: "服务器没有返回有效响应")
        }
        absorbSession(from: http)
        let json = (try? JSON.parse(data)) ?? .null
        guard (200..<300).contains(http.statusCode) else {
            throw Self.error(status: http.statusCode, json: json)
        }
        return Response(json: json, http: http)
    }

    private func authorize(_ request: inout URLRequest) {
        if let token, let url = request.url, origin.contains(url) {
            request.setValue("\(Self.sessionCookie)=\(token)", forHTTPHeaderField: "Cookie")
        }
    }

    /// The server may renew or clear the session on any response.
    private func absorbSession(from response: HTTPURLResponse) {
        guard let url = response.url, origin.contains(url) else { return }
        let fields = response.allHeaderFields.reduce(into: [String: String]()) { result, entry in
            if let key = entry.key as? String, let value = entry.value as? String { result[key] = value }
        }
        let cookies = HTTPCookie.cookies(withResponseHeaderFields: fields, for: url)
        guard let cookie = cookies.first(where: { $0.name == Self.sessionCookie }) else { return }
        if cookie.value.isEmpty || (cookie.expiresDate.map { $0 <= Date() } ?? false) {
            setToken(nil)
        } else if cookie.value != token {
            setToken(cookie.value)
        }
    }

    static func error(status: Int, json: JSON) -> StudioError {
        let message = detailMessage(json["detail"]) ?? fallbackMessage(status)
        let code = json["code"]?.string
        switch status {
        case 401:
            return StudioError(kind: .signedOut, message: message, status: status, code: code)
        case 409:
            return StudioError(kind: .conflict, message: message, status: status, code: code)
        default:
            return StudioError(kind: .rejected, message: message, status: status, code: code)
        }
    }

    private static func detailMessage(_ detail: JSON?) -> String? {
        if let text = detail?.string?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty { return text }
        let messages = detail?.array?.compactMap { item -> String? in
            if let text = item.string { return text }
            return item["msg"]?.string?.replacingOccurrences(of: "Value error, ", with: "")
        } ?? []
        return messages.isEmpty ? nil : messages.joined(separator: "；")
    }

    private static func fallbackMessage(_ status: Int) -> String {
        switch status {
        case 401: "登录已过期，请重新登录"
        case 403: "当前账号没有这项权限"
        case 404: "内容不存在或已被删除"
        case 409: "内容已经更新，请刷新后重试"
        case 413: "文件太大，无法上传"
        case 429: "操作太频繁，请稍后再试"
        case 500...599: "服务器暂时无法处理请求，请稍后再试"
        default: "请求未完成，请检查输入后重试"
        }
    }

    // MARK: - Session

    func signIn(name: String, password: String) async throws {
        try await send("POST", "/api/login", json: ["name": .string(name), "password": .string(password)])
        guard token != nil else {
            throw StudioError(kind: .unexpected, message: "服务器没有建立登录会话")
        }
    }

    func signOut() async {
        _ = try? await send("POST", "/api/logout", timeout: 8)
        setToken(nil)
    }

    func forgetSession() {
        setToken(nil)
    }

    // MARK: - Media

    /// Downloads a private file to a temporary location. Range and redirects are handled by
    /// URLSession; credentials are only sent to the site itself.
    func download(_ path: String, workspace: Int?) async throws -> (URL, HTTPURLResponse) {
        guard let url = url(path) else { throw StudioError(kind: .unexpected, message: "下载地址无效") }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 120)
        if let workspace { request.setValue(String(workspace), forHTTPHeaderField: "X-Workspace-Id") }
        authorize(&request)
        let location: URL
        let response: URLResponse
        do {
            (location, response) = try await session.download(for: request, delegate: ForeignRedirects(origin: origin))
        } catch {
            throw StudioError.connection(error)
        }
        guard let http = response as? HTTPURLResponse else {
            throw StudioError(kind: .unexpected, message: "服务器没有返回有效响应")
        }
        guard (200..<300).contains(http.statusCode) else {
            let json = (try? JSON.parse(Data(contentsOf: location))) ?? .null
            try? FileManager.default.removeItem(at: location)
            throw Self.error(status: http.statusCode, json: json)
        }
        // The downloaded file is removed when this call returns; keep a private copy.
        let kept = FileManager.default.temporaryDirectory
            .appendingPathComponent("FumiaoMedia-" + UUID().uuidString, isDirectory: false)
        try FileManager.default.moveItem(at: location, to: kept)
        return (kept, http)
    }

    /// Small private media (thumbnails, posters) held in memory.
    func data(_ path: String, workspace: Int?) async throws -> (Data, HTTPURLResponse) {
        guard let url = url(path) else { throw StudioError(kind: .unexpected, message: "地址无效") }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 60)
        if let workspace { request.setValue(String(workspace), forHTTPHeaderField: "X-Workspace-Id") }
        authorize(&request)
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request, delegate: ForeignRedirects(origin: origin))
        } catch {
            throw StudioError.connection(error)
        }
        guard let http = response as? HTTPURLResponse else {
            throw StudioError(kind: .unexpected, message: "服务器没有返回有效响应")
        }
        guard (200..<300).contains(http.statusCode) else {
            throw Self.error(status: http.statusCode, json: (try? JSON.parse(data)) ?? .null)
        }
        return (data, http)
    }
}

/// API requests stay on the site: a redirect elsewhere is refused.
private final class SameOriginRedirects: NSObject, URLSessionTaskDelegate {
    let origin: WebOrigin

    init(origin: WebOrigin) {
        self.origin = origin
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        guard let url = request.url, origin.contains(url) else { return completionHandler(nil) }
        completionHandler(request)
    }
}

/// Media may move to signed object-storage URLs. The session and workspace never go along,
/// and a redirect may not downgrade to plain HTTP.
final class ForeignRedirects: NSObject, URLSessionTaskDelegate {
    let origin: WebOrigin

    init(origin: WebOrigin) {
        self.origin = origin
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(Self.redirect(request, origin: origin))
    }

    static func redirect(_ request: URLRequest, origin: WebOrigin) -> URLRequest? {
        guard let url = request.url, ConnectionPolicy.permitsTransfer(to: url) else { return nil }
        guard !origin.contains(url) else { return request }
        var next = request
        for header in ["Cookie", "Authorization", "X-Workspace-Id"] {
            next.setValue(nil, forHTTPHeaderField: header)
        }
        return next
    }
}
