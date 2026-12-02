import Foundation
import WebKit

/// The facts about a navigation that the trust rules look at.
struct NavigationRequest {
    var url: URL
    /// `true` for top-level loads and for new windows.
    var targetsMainFrame: Bool
    /// The page asked for a new window (`target=_blank`, `window.open`).
    var opensNewWindow: Bool
    /// A person clicked a link. WebKit only opens new windows after a user gesture
    /// (`javaScriptCanOpenWindowsAutomatically` is off), so those count too.
    var isUserActivated: Bool
    /// `<a download>` or a context-menu download.
    var wantsDownload: Bool

    init(url: URL, targetsMainFrame: Bool = true, opensNewWindow: Bool = false,
         isUserActivated: Bool = false, wantsDownload: Bool = false) {
        self.url = url
        self.targetsMainFrame = targetsMainFrame
        self.opensNewWindow = opensNewWindow
        self.isUserActivated = isUserActivated
        self.wantsDownload = wantsDownload
    }

    @MainActor
    init(_ action: WKNavigationAction, opensNewWindow: Bool? = nil) {
        let newWindow = opensNewWindow ?? (action.targetFrame == nil)
        self.init(
            url: action.request.url ?? URL(string: "about:blank")!,
            targetsMainFrame: action.targetFrame?.isMainFrame ?? true,
            opensNewWindow: newWindow,
            isUserActivated: action.navigationType == .linkActivated || newWindow,
            wantsDownload: action.shouldPerformDownload
        )
    }
}

/// Trust boundary for the studio.
///
/// - The main web view only ever commits documents from the site's own origin.
/// - A link a person clicks to another site opens outside the app's trusted view
///   (default browser on the Mac, Safari view on iPhone and iPad).
/// - A page or server that tries to move the main view to another site without a
///   click (SSO gateways, misconfigured redirects, scripts) has to be confirmed, and
///   then opens in a separate in-app window that never sees native features.
/// - Same-site windows (the payment hand-off, documents) open in the in-app window
///   so they keep the session.
/// - Other URL schemes (payment apps, maps) need consent before the system opens them.
/// - Downloads come from the site, its `blob:`/`data:` URLs, or HTTPS transfers it
///   starts (signed object-storage URLs).
enum NavigationPolicy {
    enum Verdict: Equatable {
        case allow
        case download
        case cancel
        /// Another site, opened by a person: system browser or Safari view.
        case openOutside(URL)
        /// Another site without a click: ask, then show it in the in-app window.
        case confirmDeparture(URL)
        /// A non-web scheme: ask before handing it to the system.
        case confirmAppLink(URL)
        /// `mailto:`/`tel:` that a person clicked.
        case openAppLink(URL)
        /// The in-app window came back to a studio page.
        case returnToStudio(URL)
    }

    static let familiarAppSchemes: Set<String> = ["mailto", "tel", "sms", "facetime", "facetime-audio"]

    /// Navigations in the studio's main web view.
    static func main(_ request: NavigationRequest, site: WebOrigin) -> Verdict {
        let url = request.url
        switch url.scheme?.lowercased() ?? "" {
        case "http", "https":
            if site.contains(url) {
                return request.wantsDownload ? .download : .allow
            }
            if request.wantsDownload {
                return ConnectionPolicy.permitsTransfer(to: url) ? .download : .cancel
            }
            if request.isUserActivated {
                return .openOutside(url)
            }
            return request.targetsMainFrame ? .confirmDeparture(url) : .cancel
        case "blob":
            guard WebOrigin(blobURL: url) == site else { return .cancel }
            return request.wantsDownload ? .download : .allow
        case "data":
            if request.wantsDownload { return .download }
            // WebKit refuses top-level data: documents; frames may use them.
            return request.targetsMainFrame && !request.opensNewWindow ? .cancel : (request.opensNewWindow ? .cancel : .allow)
        case "about", "javascript":
            return request.opensNewWindow ? .cancel : .allow
        case "":
            return .cancel
        case let scheme where familiarAppSchemes.contains(scheme):
            return request.isUserActivated ? .openAppLink(url) : .confirmAppLink(url)
        default:
            return request.targetsMainFrame ? .confirmAppLink(url) : .cancel
        }
    }

    /// Navigations inside the in-app window used for same-site windows and confirmed departures.
    static func auxiliary(_ request: NavigationRequest, site: WebOrigin) -> Verdict {
        let url = request.url
        switch url.scheme?.lowercased() ?? "" {
        case "http", "https":
            if request.wantsDownload {
                return ConnectionPolicy.permitsTransfer(to: url) ? .download : .cancel
            }
            if site.contains(url) {
                if request.targetsMainFrame, StudioRoute.isAppPage(url) || StudioRoute.isPaymentReturn(url) {
                    return .returnToStudio(url)
                }
                return .allow
            }
            if request.opensNewWindow {
                return .openOutside(url)
            }
            guard let origin = WebOrigin(url), ConnectionPolicy.permits(origin) else {
                // Unencrypted pages go to the system browser, never into the app.
                return request.targetsMainFrame ? .openOutside(url) : .cancel
            }
            return .allow
        case "blob":
            return request.wantsDownload ? .download : (request.opensNewWindow ? .cancel : .allow)
        case "data":
            return request.wantsDownload ? .download : (request.targetsMainFrame ? .cancel : .allow)
        case "about", "javascript":
            return request.opensNewWindow ? .cancel : .allow
        case "":
            return .cancel
        case let scheme where familiarAppSchemes.contains(scheme):
            return request.isUserActivated ? .openAppLink(url) : .confirmAppLink(url)
        default:
            return request.targetsMainFrame ? .confirmAppLink(url) : .cancel
        }
    }

    enum ResponseVerdict: Equatable {
        case allow
        case download
        /// A document from another site reached the main frame.
        case leave(URL)
    }

    /// `enforceOrigin` is on for the main web view: defence in depth behind `main(_:site:)`.
    static func response(url: URL?, isMainFrame: Bool, canShowMIMEType: Bool, isAttachment: Bool,
                         site: WebOrigin, enforceOrigin: Bool) -> ResponseVerdict {
        if isAttachment || !canShowMIMEType {
            return .download
        }
        guard enforceOrigin, isMainFrame, let url else { return .allow }
        switch url.scheme?.lowercased() {
        case "http", "https":
            return site.contains(url) ? .allow : .leave(url)
        default:
            return .allow
        }
    }

    static func isAttachment(_ response: URLResponse) -> Bool {
        guard let http = response as? HTTPURLResponse,
              let disposition = http.value(forHTTPHeaderField: "Content-Disposition")
        else { return false }
        return disposition.trimmingCharacters(in: .whitespaces).lowercased().hasPrefix("attachment")
    }
}
