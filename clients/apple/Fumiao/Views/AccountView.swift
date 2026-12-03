import SwiftUI

/// Account, workspace, credits and site, for iPhone's last tab and the Mac account section.
struct AccountView: View {
    let app: AppModel
    @Bindable var session: StudioSession
    @State private var confirmsSignOut = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        Form {
            if let snapshot = session.snapshot {
                Section("账号") {
                    LabeledContent("用户", value: snapshot.me.displayName)
                    LabeledContent("站点", value: app.site.name)
                }
                Section("工作区") {
                    ForEach(snapshot.workspaces) { workspace in
                        Button {
                            Task { await session.selectWorkspace(workspace.id) }
                        } label: {
                            HStack {
                                Label(workspace.name, systemImage: workspace.symbol)
                                    .foregroundStyle(.primary)
                                Spacer()
                                if workspace.id == snapshot.workspaceID {
                                    Image(systemName: "checkmark").foregroundStyle(Palette.accent)
                                } else if session.switchingWorkspace == workspace.id {
                                    ProgressView().controlSize(.small)
                                }
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(workspace.id == snapshot.workspaceID ? .isSelected : [])
                        .accessibilityIdentifier("workspace.\(workspace.id)")
                    }
                    LabeledContent("可用积分") {
                        Text(PriceState.format(snapshot.credits.available))
                            .monospacedDigit()
                            .contentTransition(.numericText())
                    }
                    if snapshot.credits.reserved > 0 {
                        LabeledContent("生成中冻结") {
                            Text(PriceState.format(snapshot.credits.reserved)).monospacedDigit()
                        }
                    }
                }
            }
            Section {
                Button("在浏览器中充值或管理…") { openURL(app.site.entryURL) }
                    .accessibilityHint("在系统浏览器打开 \(app.site.name) 的网页工作台，需要在浏览器中登录")
                    .accessibilityIdentifier("account.web")
            } footer: {
                Text("充值、成员和模型管理在网页工作台完成，凭据不会从本应用带过去。")
            }
            Section {
                Button("切换站点…") { app.wantsSiteList = true }
                    .accessibilityIdentifier("account.sites")
                Button("退出登录", role: .destructive) { confirmsSignOut = true }
                    .accessibilityIdentifier("account.signOut")
            }
        }
        .formStyle(.grouped)
        .navigationTitle("我的")
        .confirmationDialog("退出登录？", isPresented: $confirmsSignOut, titleVisibility: .visible) {
            Button("退出登录", role: .destructive) { Task { await app.signOut() } }
        } message: {
            Text("本机保存的草稿会保留，再次登录同一账号后继续编辑。")
        }
    }
}

extension View {
    /// Confirms generating a job again against the quoted maximum and the balance.
    func generationConfirmation(_ session: StudioSession) -> some View {
        alert(
            "确认再次生成",
            isPresented: Binding(get: { session.confirmation != nil }, set: { if !$0 { session.dismissConfirmation() } }),
            presenting: session.confirmation
        ) { request in
            Button(request.allowed ? "确认生成" : "积分不足") { Task { await session.confirm(request) } }
                .disabled(!request.allowed)
            Button("取消", role: .cancel) { session.dismissConfirmation() }
        } message: { request in
            Text(request.message)
        }
    }
}
