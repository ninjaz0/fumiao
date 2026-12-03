import Foundation
import Observation

/// The app's top level: which site is open and whether someone is signed in to it.
@MainActor
@Observable
final class AppModel {
    enum Phase: Equatable {
        /// Checking a saved session.
        case restoring
        case signedOut
        case signedIn(StudioSession)

        static func == (lhs: Phase, rhs: Phase) -> Bool {
            switch (lhs, rhs) {
            case (.restoring, .restoring), (.signedOut, .signedOut): true
            case let (.signedIn(a), .signedIn(b)): a === b
            default: false
            }
        }
    }

    static let shared = AppModel()

    let sites = SiteStore()
    let network = NetworkMonitor()
    private(set) var phase: Phase = .restoring
    /// Shown on the sign-in screen, e.g. after a session expired.
    private(set) var signInMessage: String?
    var wantsSiteList = false

    private var restoreTask: Task<Void, Never>?

    private init() {}

    var site: Site { sites.current }

    var session: StudioSession? {
        if case let .signedIn(session) = phase { return session }
        return nil
    }

    /// Resumes the saved session of the current site, if there is one.
    func restore() {
        restoreTask?.cancel()
        let site = sites.current
        guard let token = CredentialStore.token(for: site.origin) else {
            phase = .signedOut
            return
        }
        phase = .restoring
        let session = makeSession(site: site, client: StudioClient(origin: site.origin, token: token))
        restoreTask = Task {
            await session.refresh()
            guard !Task.isCancelled, sites.current.origin == site.origin else { return }
            if session.snapshot != nil {
                phase = .signedIn(session)
                session.start()
            } else if session.client.isSignedIn {
                // Offline or the server is down: open the studio and keep retrying there.
                phase = .signedIn(session)
                session.start()
            } else {
                phase = .signedOut
            }
        }
    }

    func signIn(name: String, password: String) async throws {
        let site = sites.current
        let client = StudioClient(origin: site.origin, token: nil)
        try await client.signIn(name: name, password: password)
        guard sites.current.origin == site.origin else { return }
        let session = makeSession(site: site, client: client)
        await session.refresh()
        if let error = session.loadError, session.snapshot == nil {
            if error.kind != .signedOut { client.forgetSession() }
            throw error
        }
        signInMessage = nil
        phase = .signedIn(session)
        session.start()
    }

    func register(name: String, nickname: String, password: String, code: String) async throws {
        let client = StudioClient(origin: sites.current.origin, token: nil)
        try await client.send("POST", "/api/register", json: [
            "name": .string(name), "nickname": .string(nickname), "password": .string(password), "code": .string(code),
        ])
        try await signIn(name: name, password: password)
    }

    /// Opens another site. Each site keeps its own session, so a site you already signed
    /// in to opens straight into its studio.
    func open(_ site: Site) {
        guard site.origin != sites.current.origin else { return }
        session?.pause()
        sites.makeCurrent(site)
        signInMessage = nil
        restore()
    }

    func remove(_ site: Site) {
        CredentialStore.remove(for: site.origin)
        DraftArchive.removeAll(site: site)
        let wasCurrent = site.origin == sites.current.origin
        sites.remove(site)
        if wasCurrent { restore() }
    }

    private func makeSession(site: Site, client: StudioClient) -> StudioSession {
        let session = StudioSession(site: site, client: client)
        session.onExpired = { [weak self, weak session] in
            guard let self, let session, self.session === session || self.phase == .restoring else { return }
            self.signInMessage = "登录已过期，请重新登录"
            self.phase = .signedOut
        }
        return session
    }

    func signOut() async {
        guard let session else { return }
        await session.signOut()
        signInMessage = nil
        phase = .signedOut
    }
}
