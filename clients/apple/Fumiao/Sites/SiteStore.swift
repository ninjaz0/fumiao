import Foundation
import Observation

/// What the app remembers per site between launches.
struct SiteState: Codable, Equatable {
    /// `path?query` of the last studio page, see `StudioRoute.restorablePage`.
    var lastPage: String?
    /// The page's last appearance, used to paint the first frame before the page loads.
    var prefersDark: Bool?
    /// Page zoom on the Mac.
    var pageZoom: Double?
}

/// The list of sites and which one opens by default.
///
/// User defaults keys:
/// - `FumiaoServerOrigin`: the current site origin. Changing sites from the menu
///   writes it; a launch argument (`-FumiaoServerOrigin https://…`) or managed
///   configuration overrides it for that launch.
/// - `FumiaoSites`: self-hosted origins the person added.
/// - `FumiaoSiteState`: per-site restoration state.
///
/// The built-in site comes from the bundle's `FumiaoStudioURL`, falling back to
/// `https://nvmes.com/studio`. Every value is checked against `ConnectionPolicy`.
@MainActor
@Observable
final class SiteStore {
    static let currentSiteKey = "FumiaoServerOrigin"
    static let savedSitesKey = "FumiaoSites"
    static let siteStateKey = "FumiaoSiteState"
    static let bundledStudioURLKey = "FumiaoStudioURL"
    static let fallbackStudioURL = "https://nvmes.com/studio"

    let builtIn: Site
    private(set) var saved: [WebOrigin]
    private(set) var current: Site

    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private var states: [String: SiteState]

    init(defaults: UserDefaults = .standard, bundle: Bundle = .main) {
        self.defaults = defaults
        let bundled = SiteAddress.configured(bundle.object(forInfoDictionaryKey: Self.bundledStudioURLKey) as? String)
            ?? SiteAddress.configured(Self.fallbackStudioURL)!
        builtIn = Site(origin: bundled, isBuiltIn: true)

        var seen: Set<WebOrigin> = [bundled]
        saved = (defaults.stringArray(forKey: Self.savedSitesKey) ?? [])
            .compactMap(SiteAddress.configured)
            .filter { seen.insert($0).inserted }

        if let configured = SiteAddress.configured(defaults.string(forKey: Self.currentSiteKey)) {
            current = Site(origin: configured, isBuiltIn: configured == bundled)
        } else {
            current = builtIn
        }

        if let data = defaults.data(forKey: Self.siteStateKey),
           let decoded = try? JSONDecoder().decode([String: SiteState].self, from: data) {
            states = decoded
        } else {
            states = [:]
        }
    }

    /// The built-in site first, then added sites, then a configured site that is not saved.
    var all: [Site] {
        var list = [builtIn] + saved.map { Site(origin: $0, isBuiltIn: false) }
        if !list.contains(where: { $0.origin == current.origin }) {
            list.append(current)
        }
        return list
    }

    func site(for origin: WebOrigin) -> Site {
        Site(origin: origin, isBuiltIn: origin == builtIn.origin)
    }

    /// Opens `site` in new windows and on the next launch.
    func makeCurrent(_ site: Site) {
        current = site
        defaults.set(site.origin.serialized, forKey: Self.currentSiteKey)
    }

    @discardableResult
    func add(_ origin: WebOrigin) -> Site {
        if origin != builtIn.origin, !saved.contains(origin) {
            saved.append(origin)
            defaults.set(saved.map(\.serialized), forKey: Self.savedSitesKey)
        }
        return site(for: origin)
    }

    func remove(_ site: Site) {
        guard !site.isBuiltIn else { return }
        saved.removeAll { $0 == site.origin }
        defaults.set(saved.map(\.serialized), forKey: Self.savedSitesKey)
        forgetState(for: site)
        if current.origin == site.origin {
            makeCurrent(builtIn)
        }
    }

    func state(for site: Site) -> SiteState {
        states[site.id] ?? SiteState()
    }

    func updateState(for site: Site, _ change: (inout SiteState) -> Void) {
        var state = states[site.id] ?? SiteState()
        let before = state
        change(&state)
        guard state != before else { return }
        states[site.id] = state
        persistStates()
    }

    func forgetState(for site: Site) {
        guard states.removeValue(forKey: site.id) != nil else { return }
        persistStates()
    }

    private func persistStates() {
        if let data = try? JSONEncoder().encode(states) {
            defaults.set(data, forKey: Self.siteStateKey)
        }
    }
}
