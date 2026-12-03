import SwiftUI

#if os(macOS)
import AppKit
#else
import UIKit
#endif

@main
struct FumiaoApp: App {
    #if os(iOS)
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    #endif
    @State private var app = AppModel.shared

    var body: some Scene {
        WindowGroup {
            RootView(app: app)
        }
        #if os(macOS)
        .defaultSize(width: 1180, height: 800)
        .windowToolbarStyle(.unified(showsTitle: true))
        #endif
        .commands {
            StudioCommands(app: app)
        }
    }
}

/// Where a window is, so menu commands act on it.
struct StudioNavigationKey: FocusedValueKey {
    typealias Value = StudioNavigation
}

extension FocusedValues {
    var studioNavigation: StudioNavigation? {
        get { self[StudioNavigationKey.self] }
        set { self[StudioNavigationKey.self] = newValue }
    }
}

/// Menu bar commands on the Mac and keyboard shortcuts on iPad.
struct StudioCommands: Commands {
    let app: AppModel
    @FocusedValue(\.studioNavigation) private var navigation

    var body: some Commands {
        CommandGroup(replacing: .newItem) {}
        CommandMenu("创作") {
            Button("新建创作") { navigation?.show(.create) }
                .keyboardShortcut("n")
                .disabled(navigation == nil)
            Button("生成") {
                guard let session = app.session else { return }
                Task { await session.submit() }
            }
            .keyboardShortcut(.return, modifiers: .command)
            .disabled(app.session?.blocker != nil || app.session?.isSubmitting == true)
            Divider()
            Button("刷新") {
                guard let session = app.session else { return }
                Task { await session.refresh() }
            }
            .keyboardShortcut("r")
            .disabled(app.session == nil)
        }
        CommandGroup(before: .sidebar) {
            Button("创作") { navigation?.show(.create) }
                .keyboardShortcut("1")
                .disabled(navigation == nil)
            Button("任务") { navigation?.show(.tasks) }
                .keyboardShortcut("2")
                .disabled(navigation == nil)
            Button("资产库") { navigation?.show(.library) }
                .keyboardShortcut("3")
                .disabled(navigation == nil)
            Divider()
        }
        CommandMenu("站点") {
            ForEach(app.sites.all) { site in
                Button {
                    app.open(site)
                } label: {
                    if site.origin == app.site.origin {
                        Label(site.name, systemImage: "checkmark")
                    } else {
                        Text(site.name)
                    }
                }
            }
            Divider()
            Button("添加或管理站点…") { app.wantsSiteList = true }
                .keyboardShortcut("k", modifiers: [.command, .shift])
            if app.session != nil {
                Divider()
                Button("退出登录") { Task { await app.signOut() } }
            }
        }
    }
}

#if os(iOS)
enum QuickAction {
    static let sites = "com.nvmes.fumiao.sites"
}

/// The home-screen quick action “切换站点”.
@MainActor
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        application.shortcutItems = [
            UIApplicationShortcutItem(type: QuickAction.sites, localizedTitle: "切换站点", localizedSubtitle: nil,
                                      icon: UIApplicationShortcutIcon(systemImageName: "server.rack"), userInfo: nil),
        ]
        return true
    }

    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        if options.shortcutItem?.type == QuickAction.sites { AppModel.shared.wantsSiteList = true }
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }
}

@MainActor
final class SceneDelegate: NSObject, UIWindowSceneDelegate {
    func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem,
                     completionHandler: @escaping (Bool) -> Void) {
        let handled = shortcutItem.type == QuickAction.sites
        if handled { AppModel.shared.wantsSiteList = true }
        completionHandler(handled)
    }
}
#endif
