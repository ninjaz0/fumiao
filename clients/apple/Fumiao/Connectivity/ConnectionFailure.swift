import Foundation

/// Why a site could not be shown, phrased for people rather than for logs.
enum ConnectionFailure: Equatable {
    case offline
    case unreachable
    case timedOut
    /// TLS failed or the certificate is not trusted. Never bypassed.
    case insecure
    /// App Transport Security refused a plain HTTP connection.
    case blocked
    /// The page's web process stopped repeatedly.
    case crashed
    case other(code: Int, description: String)

    init(error: Error) {
        let error = error as NSError
        guard error.domain == NSURLErrorDomain else {
            self = .other(code: error.code, description: error.localizedDescription)
            return
        }
        switch error.code {
        case NSURLErrorNotConnectedToInternet, NSURLErrorDataNotAllowed, NSURLErrorInternationalRoamingOff,
             NSURLErrorCallIsActive:
            self = .offline
        case NSURLErrorTimedOut:
            self = .timedOut
        case NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost, NSURLErrorDNSLookupFailed,
             NSURLErrorNetworkConnectionLost, NSURLErrorCannotLoadFromNetwork, NSURLErrorResourceUnavailable,
             NSURLErrorBadServerResponse:
            self = .unreachable
        case NSURLErrorSecureConnectionFailed, NSURLErrorServerCertificateHasBadDate,
             NSURLErrorServerCertificateUntrusted, NSURLErrorServerCertificateHasUnknownRoot,
             NSURLErrorServerCertificateNotYetValid, NSURLErrorClientCertificateRejected,
             NSURLErrorClientCertificateRequired:
            self = .insecure
        case NSURLErrorAppTransportSecurityRequiresSecureConnection:
            self = .blocked
        default:
            self = .other(code: error.code, description: error.localizedDescription)
        }
    }

    /// Navigation errors that only mean "this load was replaced or handed off".
    static func isIgnorable(_ error: Error) -> Bool {
        let error = error as NSError
        if error.domain == NSURLErrorDomain, error.code == NSURLErrorCancelled { return true }
        // 102: frame load interrupted by a policy decision (download, external link).
        // 204: media handed to the built-in player.
        if error.domain == "WebKitErrorDomain", error.code == 102 || error.code == 204 { return true }
        return false
    }

    /// Transient problems are retried on a schedule; certificate and policy problems need a person.
    var allowsAutomaticRetry: Bool {
        switch self {
        case .offline, .unreachable, .timedOut, .other: true
        case .insecure, .blocked, .crashed: false
        }
    }

    var symbol: String {
        switch self {
        case .offline: "wifi.slash"
        case .unreachable, .timedOut, .other: "exclamationmark.icloud"
        case .insecure, .blocked: "lock.trianglebadge.exclamationmark"
        case .crashed: "arrow.clockwise.circle"
        }
    }

    func title(host: String) -> String {
        switch self {
        case .offline: "当前没有网络连接"
        case .unreachable: "无法连接到 \(host)"
        case .timedOut: "连接 \(host) 超时"
        case .insecure: "无法建立安全连接"
        case .blocked: "连接未加密"
        case .crashed: "页面意外停止"
        case .other: "页面无法打开"
        }
    }

    func message(host: String) -> String {
        switch self {
        case .offline:
            "请检查 Wi‑Fi 或蜂窝网络，恢复后会自动重新连接。"
        case .unreachable:
            "站点可能暂时不可用，或者地址有误。稍后会自动重试。"
        case .timedOut:
            "网络较慢或站点繁忙。稍后会自动重试。"
        case .insecure:
            "\(host) 的证书无效或不受信任。为保护账号和私有媒体，应用不会继续连接。请联系站点管理员。"
        case .blocked:
            "这个地址没有使用 HTTPS，应用不会通过未加密的连接打开工作台。"
        case .crashed:
            "页面多次意外退出。可以重新载入，或稍后再试。"
        case let .other(_, description):
            description
        }
    }

    /// A short line for banners shown over an already loaded page.
    var bannerTitle: String {
        switch self {
        case .offline: "当前没有网络连接"
        case .timedOut: "页面加载超时"
        case .insecure, .blocked: "无法建立安全连接"
        case .unreachable, .crashed, .other: "页面没有打开"
        }
    }
}

/// Backoff for automatic retries: quick at first, then every 30 seconds.
enum RetrySchedule {
    static func delay(afterAttempt attempt: Int) -> Double {
        let steps: [Double] = [2, 4, 8, 15, 30]
        return steps[min(max(attempt, 0), steps.count - 1)]
    }
}
