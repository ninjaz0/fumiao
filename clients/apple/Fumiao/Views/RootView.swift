import SwiftUI

/// Signed out, restoring a session, or in the studio of the current site.
struct RootView: View {
    @Bindable var app: AppModel
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var started = false

    var body: some View {
        Group {
            switch app.phase {
            case .restoring:
                LaunchScreen()
                    .transition(.opacity)
            case .signedOut:
                LoginView(app: app)
                    .transition(.opacity)
            case let .signedIn(session):
                StudioRootView(app: app, session: session)
                    .id(ObjectIdentifier(session))
                    .transition(.opacity)
            }
        }
        .animation(Motion.enter(reduceMotion: reduceMotion), value: app.phase)
        .sheet(isPresented: $app.wantsSiteList) {
            SitesView(store: app.sites, current: app.site, open: { app.open($0) }, remove: { app.remove($0) })
        }
        .onAppear {
            guard !started else { return }
            started = true
            app.restore()
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .active: app.session?.start()
            case .background: app.session?.pause()
            default: break
            }
        }
    }
}

private struct LaunchScreen: View {
    var body: some View {
        VStack(spacing: 18) {
            BrandMark(size: 52)
            ProgressView()
                .controlSize(.small)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("正在打开弗淼")
    }
}
