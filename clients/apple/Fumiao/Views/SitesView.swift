import SwiftUI

/// Choose the studio site this window shows, or add a self-hosted one. Each site keeps its
/// own sign-in; accounts, workspaces and permissions stay with the site's server.
struct SitesView: View {
    let store: SiteStore
    let current: Site
    let open: (Site) -> Void
    let remove: (Site) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var address = ""
    @State private var phase = Phase.idle
    @State private var check: Task<Void, Never>?
    @FocusState private var addressFocused: Bool

    enum Phase: Equatable {
        case idle
        case checking(WebOrigin)
        case problem(String)
        /// The address redirects to another origin: offer to use that one.
        case moved(from: WebOrigin, to: WebOrigin)
        /// The address answered, but not as a Fumiao instance (or not right now).
        case unverified(WebOrigin, String)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    ForEach(store.all) { site in
                        row(site)
                    }
                } header: {
                    Text("站点")
                } footer: {
                    Text("每个站点单独保存登录状态和草稿。账号、工作区和权限由站点服务器管理。")
                }

                Section {
                    TextField("studio.example.com", text: $address)
                        .textContentType(.URL)
                        .autocorrectionDisabled()
                        #if os(iOS)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        #endif
                        .focused($addressFocused)
                        .onSubmit(connect)
                        .disabled(isChecking)
                        .accessibilityLabel("自部署站点地址")
                        .accessibilityIdentifier("site-address")
                    Button(action: connect) {
                        HStack(spacing: 8) {
                            if isChecking { ProgressView().controlSize(.small) }
                            Text(isChecking ? "正在检查…" : "连接")
                        }
                    }
                    .disabled(isChecking || address.trimmingCharacters(in: .whitespaces).isEmpty)
                    .accessibilityIdentifier("connect-site")
                    phaseDetail
                } header: {
                    Text("添加自部署站点")
                } footer: {
                    Text(ConnectionPolicy.allowsLoopbackHTTP
                         ? "输入弗淼站点的 HTTPS 地址。调试版本也可以连接本机地址，例如 http://127.0.0.1:3000。"
                         : "输入弗淼站点的 HTTPS 地址，证书需要受系统信任。")
                }
            }
            .formStyle(.grouped)
            .navigationTitle("站点")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") { dismiss() }
                }
            }
        }
        #if os(macOS)
        .frame(minWidth: 460, idealWidth: 500, minHeight: 420, idealHeight: 480)
        #endif
        .onDisappear { check?.cancel() }
        .animation(Motion.enter(reduceMotion: false), value: phase)
    }

    private var isChecking: Bool {
        if case .checking = phase { return true }
        return false
    }

    private func row(_ site: Site) -> some View {
        Button {
            choose(site)
        } label: {
            HStack(spacing: 12) {
                Image(systemName: site.isBuiltIn ? "sparkles" : "server.rack")
                    .foregroundStyle(Palette.accent)
                    .frame(width: 22)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(site.name)
                        .foregroundStyle(.primary)
                    Text(site.isBuiltIn ? "弗淼官方站点" : (site.origin.isSecure ? "自部署站点" : "本机开发站点"))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                if site.origin == current.origin {
                    Image(systemName: "checkmark")
                        .foregroundStyle(Palette.accent)
                        .accessibilityLabel("当前站点")
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(site.origin == current.origin ? .isSelected : [])
        .contextMenu {
            if !site.isBuiltIn {
                Button("移除站点", role: .destructive) { remove(site) }
            }
        }
        #if os(iOS)
        .swipeActions {
            if !site.isBuiltIn {
                Button("移除", role: .destructive) { remove(site) }
            }
        }
        #endif
    }

    @ViewBuilder private var phaseDetail: some View {
        switch phase {
        case .idle, .checking:
            EmptyView()
        case let .problem(message):
            Label(message, systemImage: "exclamationmark.circle")
                .font(.footnote)
                .foregroundStyle(.red)
        case let .moved(from, to):
            VStack(alignment: .leading, spacing: 8) {
                Text("\(from.displayName) 跳转到了 \(to.displayName)。")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                Button("改用 \(to.displayName)") { verify(to) }
            }
        case let .unverified(origin, message):
            VStack(alignment: .leading, spacing: 8) {
                Text(message)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                Button("仍然添加 \(origin.displayName)") { choose(store.add(origin)) }
            }
        }
    }

    private func choose(_ site: Site) {
        open(site)
        dismiss()
    }

    private func connect() {
        guard !isChecking else { return }
        switch SiteAddress.parse(address) {
        case let .failure(problem):
            phase = .problem(problem.message)
        case let .success(origin):
            if let known = store.all.first(where: { $0.origin == origin }) {
                choose(known)
            } else {
                verify(origin)
            }
        }
    }

    private func verify(_ origin: WebOrigin) {
        check?.cancel()
        phase = .checking(origin)
        check = Task {
            let outcome = await SiteProbe.check(origin)
            guard !Task.isCancelled else { return }
            switch outcome {
            case .fumiao:
                phase = .idle
                choose(store.add(origin))
            case let .moved(target):
                phase = .moved(from: origin, to: target)
            case let .unrecognised(status):
                let code = status.map { "（HTTP \($0)）" } ?? ""
                phase = .unverified(origin, "这个地址有响应，但没有确认自己是弗淼站点\(code)。请核对地址。")
            case let .failed(failure):
                if failure.allowsAutomaticRetry {
                    phase = .unverified(origin, failure.message(host: origin.displayName))
                } else {
                    phase = .problem(failure.message(host: origin.displayName))
                }
            }
        }
    }
}
