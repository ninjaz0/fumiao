import SwiftUI

/// Sections of the studio.
enum StudioSection: String, Hashable, CaseIterable, Identifiable {
    case create, tasks, library, account

    var id: String { rawValue }

    var title: String {
        switch self {
        case .create: "创作"
        case .tasks: "任务"
        case .library: "资产库"
        case .account: "我的"
        }
    }

    var symbol: String {
        switch self {
        case .create: "sparkles"
        case .tasks: "list.bullet.rectangle"
        case .library: "square.grid.2x2"
        case .account: "person.crop.circle"
        }
    }
}

/// One item the detail view can show and page through.
enum MediaItem: Hashable {
    case job(Int)
    case asset(String)
}

/// Opening a detail remembers the list it came from, so paging stays inside the filter.
struct MediaRoute: Hashable {
    let item: MediaItem
    let context: [MediaItem]
}

/// Per-window navigation: section, pushed details and the library filter.
@MainActor
@Observable
final class StudioNavigation {
    var section: StudioSection? = .create
    var createPath: [MediaRoute] = []
    var tasksPath: [MediaRoute] = []
    var libraryPath: [MediaRoute] = []
    var library = LibraryFilter()
    /// Asks the composer to focus its prompt.
    var promptFocusRequest: UUID?

    /// Shows a section's main list or composer, closing any detail open in it.
    func show(_ section: StudioSection) {
        self.section = section
        switch section {
        case .create: createPath = []
        case .tasks: tasksPath = []
        case .library: libraryPath = []
        case .account: break
        }
    }

    func open(_ route: MediaRoute, in section: StudioSection) {
        self.section = section
        switch section {
        case .create: createPath.append(route)
        case .tasks: tasksPath = [route]
        case .library: libraryPath.append(route)
        case .account: break
        }
    }
}

/// The signed-in studio: a sidebar on the Mac and iPad, tabs on iPhone.
struct StudioRootView: View {
    let app: AppModel
    @Bindable var session: StudioSession
    @State private var navigation = StudioNavigation()
    #if os(iOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    #endif
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        content
            .focusedSceneValue(\.studioNavigation, navigation)
            .overlay(alignment: .top) {
                NoticeStack(notices: session.notices, dismiss: session.dismissNotice)
            }
            .overlay(alignment: .top) {
                if !app.network.isOnline {
                    OfflineBadge()
                        .transition(Motion.reveal(from: .top, reduceMotion: reduceMotion))
                }
            }
            .animation(Motion.enter(reduceMotion: reduceMotion), value: app.network.isOnline)
            .generationConfirmation(session)
            .onChange(of: session.focus) { _, request in
                guard let request else { return }
                session.consumeFocus()
                navigation.open(MediaRoute(item: .job(request.job), context: TaskFilter.all.items(session)), in: .tasks)
            }
            .onChange(of: app.network.isOnline) { _, online in
                if online { Task { await session.refresh() } }
            }
            .onChange(of: session.composeRequest) { _, request in
                // A history version or image was loaded: show the editor.
                guard request != nil else { return }
                navigation.show(.create)
                navigation.promptFocusRequest = UUID()
            }
            .onChange(of: session.snapshot?.workspaceID) { old, new in
                // Details of the previous workspace close; filters stay.
                guard old != nil, old != new else { return }
                navigation.createPath = []
                navigation.tasksPath = []
                navigation.libraryPath = []
            }
    }

    @ViewBuilder private var content: some View {
        #if os(iOS)
        if sizeClass == .compact {
            StudioTabs(app: app, session: session, navigation: navigation)
        } else {
            StudioSplit(app: app, session: session, navigation: navigation)
        }
        #else
        StudioSplit(app: app, session: session, navigation: navigation)
        #endif
    }
}

/// Sidebar navigation for the Mac and iPad.
private struct StudioSplit: View {
    let app: AppModel
    @Bindable var session: StudioSession
    @Bindable var navigation: StudioNavigation

    var body: some View {
        NavigationSplitView {
            List(selection: $navigation.section) {
                Section {
                    sidebarRow(.create)
                    sidebarRow(.tasks, badge: session.snapshot?.jobs.filter { $0.status.isActive }.count ?? 0)
                    sidebarRow(.library)
                }
                Section("资产") {
                    ForEach(LibraryFilter.Scope.allCases) { scope in
                        Button {
                            navigation.library.scope = scope
                            navigation.section = .library
                            navigation.libraryPath = []
                        } label: {
                            Label(scope.title, systemImage: scope.symbol)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("nav.library.\(scope.rawValue)")
                    }
                }
            }
            .navigationTitle("弗淼")
            #if os(macOS)
            .navigationSplitViewColumnWidth(min: 200, ideal: 230, max: 300)
            #endif
            .safeAreaInset(edge: .bottom) {
                SidebarFooter(app: app, session: session)
            }
        } detail: {
            switch navigation.section ?? .create {
            case .create:
                NavigationStack(path: $navigation.createPath) {
                    ComposerView(session: session, navigation: navigation)
                        .mediaDestinations(session)
                }
            case .tasks:
                NavigationStack(path: $navigation.tasksPath) {
                    TasksView(session: session, navigation: navigation)
                        .mediaDestinations(session)
                }
            case .library:
                NavigationStack(path: $navigation.libraryPath) {
                    LibraryView(session: session, navigation: navigation)
                        .mediaDestinations(session)
                }
            case .account:
                NavigationStack {
                    AccountView(app: app, session: session)
                }
            }
        }
    }

    private func sidebarRow(_ section: StudioSection, badge: Int = 0) -> some View {
        Label(section.title, systemImage: section.symbol)
            .badge(badge)
            .tag(section)
            .accessibilityIdentifier("nav.\(section.rawValue)")
    }
}

/// Tabs for iPhone, each with its own navigation stack so going back keeps the list,
/// its filter and its scroll position.
private struct StudioTabs: View {
    let app: AppModel
    @Bindable var session: StudioSession
    @Bindable var navigation: StudioNavigation

    var body: some View {
        TabView(selection: Binding(get: { navigation.section ?? .create }, set: { navigation.section = $0 })) {
            NavigationStack(path: $navigation.createPath) {
                ComposerView(session: session, navigation: navigation)
                    .mediaDestinations(session)
            }
            .tabItem { Label(StudioSection.create.title, systemImage: StudioSection.create.symbol) }
            .tag(StudioSection.create)
            .accessibilityIdentifier("nav.create")

            NavigationStack(path: $navigation.tasksPath) {
                TasksView(session: session, navigation: navigation)
                    .mediaDestinations(session)
            }
            .tabItem { Label(StudioSection.tasks.title, systemImage: StudioSection.tasks.symbol) }
            .badge(session.snapshot?.jobs.filter { $0.status.isActive }.count ?? 0)
            .tag(StudioSection.tasks)
            .accessibilityIdentifier("nav.tasks")

            NavigationStack(path: $navigation.libraryPath) {
                LibraryView(session: session, navigation: navigation)
                    .mediaDestinations(session)
            }
            .tabItem { Label(StudioSection.library.title, systemImage: StudioSection.library.symbol) }
            .tag(StudioSection.library)
            .accessibilityIdentifier("nav.library")

            NavigationStack {
                AccountView(app: app, session: session)
            }
            .tabItem { Label(StudioSection.account.title, systemImage: StudioSection.account.symbol) }
            .tag(StudioSection.account)
            .accessibilityIdentifier("nav.account")
        }
    }
}

/// Workspace, credits and account, always one click away in the sidebar.
private struct SidebarFooter: View {
    let app: AppModel
    @Bindable var session: StudioSession
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Divider()
            if let snapshot = session.snapshot {
                WorkspaceMenu(session: session)
                HStack(spacing: 6) {
                    Image(systemName: "circle.hexagongrid")
                        .foregroundStyle(.secondary)
                        .accessibilityHidden(true)
                    Text("\(PriceState.format(snapshot.credits.available)) 积分可用")
                        .monospacedDigit()
                        .contentTransition(.numericText())
                }
                .font(.footnote)
                .foregroundStyle(.secondary)
                .accessibilityIdentifier("credits.available")
                Menu {
                    Text(snapshot.me.displayName)
                    Text(app.site.name)
                    Divider()
                    Button("在浏览器中充值或管理…") { openURL(app.site.entryURL) }
                    Button("切换站点…") { app.wantsSiteList = true }
                    Button("退出登录", role: .destructive) { Task { await app.signOut() } }
                } label: {
                    Label(snapshot.me.displayName, systemImage: "person.crop.circle")
                        .font(.footnote)
                }
                .menuStyle(.borderlessButton)
                .accessibilityIdentifier("account.menu")
            } else {
                ProgressView().controlSize(.small)
            }
        }
        .padding(.horizontal, 14)
        .padding(.bottom, 12)
    }
}

/// Picks the workspace every request is sent to.
struct WorkspaceMenu: View {
    @Bindable var session: StudioSession

    var body: some View {
        if let snapshot = session.snapshot, snapshot.workspaces.count <= 1 {
            Label(snapshot.workspace?.name ?? "工作区", systemImage: snapshot.workspace?.symbol ?? "square.stack")
                .accessibilityLabel("工作区：\(snapshot.workspace?.name ?? "")")
                .accessibilityIdentifier("workspace.menu")
        } else if let snapshot = session.snapshot {
            Menu {
                ForEach(snapshot.workspaces) { workspace in
                    Button {
                        Task { await session.selectWorkspace(workspace.id) }
                    } label: {
                        if workspace.id == snapshot.workspaceID {
                            Label(workspace.name, systemImage: "checkmark")
                        } else {
                            Label(workspace.name, systemImage: workspace.symbol)
                        }
                    }
                }
            } label: {
                HStack(spacing: 6) {
                    Label(snapshot.workspace?.name ?? "工作区", systemImage: snapshot.workspace?.symbol ?? "square.stack")
                    if session.switchingWorkspace != nil { ProgressView().controlSize(.mini) }
                }
            }
            .menuStyle(.borderlessButton)
            .fixedSize()
            .accessibilityLabel("工作区：\(snapshot.workspace?.name ?? "")")
            .accessibilityIdentifier("workspace.menu")
        }
    }
}

private struct OfflineBadge: View {
    var body: some View {
        Label("当前没有网络连接，草稿会保留在本机", systemImage: "wifi.slash")
            .font(.footnote.weight(.medium))
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(.regularMaterial, in: Capsule())
            .padding(.top, 6)
            .accessibilityIdentifier("network.offline")
    }
}

/// Floating notices for the whole window.
struct NoticeStack: View {
    let notices: [Notice]
    let dismiss: (Notice.ID) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(spacing: 8) {
            ForEach(notices) { notice in
                NoticeBanner(notice: notice) { dismiss(notice.id) }
                    .transition(Motion.reveal(from: .top, reduceMotion: reduceMotion))
            }
        }
        .padding(.horizontal, 12)
        .padding(.top, 8)
        .animation(Motion.enter(reduceMotion: reduceMotion), value: notices)
    }
}
