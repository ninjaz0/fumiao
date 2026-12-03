import SwiftUI

/// Native sign-in and registration for the current site. The session stays on this device
/// and is only ever sent to this site.
struct LoginView: View {
    @Bindable var app: AppModel

    private enum Mode { case signIn, register }
    private enum Field: Hashable { case username, password, nickname, code }

    @State private var mode = Mode.signIn
    @State private var username = ""
    @State private var password = ""
    @State private var nickname = ""
    @State private var code = ""
    @State private var busy = false
    @State private var problem: String?
    @State private var task: Task<Void, Never>?
    @FocusState private var focus: Field?

    private var canSubmit: Bool {
        !busy && !username.trimmingCharacters(in: .whitespaces).isEmpty && !password.isEmpty
            && (mode == .signIn || !nickname.trimmingCharacters(in: .whitespaces).isEmpty)
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 28) {
                VStack(spacing: 12) {
                    BrandMark(size: 56)
                    Text(mode == .signIn ? "登录弗淼" : "注册弗淼账号")
                        .font(.title.weight(.semibold))
                        .accessibilityAddTraits(.isHeader)
                    Button {
                        app.wantsSiteList = true
                    } label: {
                        Label(app.site.name, systemImage: app.site.isBuiltIn ? "sparkles" : "server.rack")
                            .font(.subheadline)
                    }
                    .buttonStyle(.borderless)
                    .help("切换站点")
                    .accessibilityLabel("站点：\(app.site.name)，切换站点")
                    .accessibilityIdentifier("login.site")
                }

                VStack(spacing: 12) {
                    TextField("用户名", text: $username)
                        .textContentType(.username)
                        .autocorrectionDisabled()
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                        .focused($focus, equals: .username)
                        .submitLabel(.next)
                        .onSubmit { focus = .password }
                        .accessibilityIdentifier("login.username")
                    SecureField("密码", text: $password)
                        .textContentType(mode == .signIn ? .password : .newPassword)
                        .focused($focus, equals: .password)
                        .submitLabel(mode == .signIn ? .go : .next)
                        .onSubmit { mode == .signIn ? submit() : (focus = .nickname) }
                        .accessibilityIdentifier("login.password")
                    if mode == .register {
                        TextField("昵称", text: $nickname)
                            .textContentType(.nickname)
                            .focused($focus, equals: .nickname)
                            .accessibilityIdentifier("register.nickname")
                        TextField("邀请码（选填）", text: $code)
                            .autocorrectionDisabled()
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            #endif
                            .focused($focus, equals: .code)
                            .onSubmit(submit)
                            .accessibilityIdentifier("register.code")
                    }
                }
                .textFieldStyle(.roundedBorder)
                .controlSize(.large)
                .disabled(busy)

                if let message = problem ?? app.signInMessage {
                    Label(message, systemImage: problem == nil ? "info.circle" : "exclamationmark.circle")
                        .font(.callout)
                        .foregroundStyle(problem == nil ? Color.secondary : Color.red)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityIdentifier("login.message")
                }

                VStack(spacing: 14) {
                    Button(action: submit) {
                        HStack(spacing: 8) {
                            if busy { ProgressView().controlSize(.small) }
                            Text(busy ? "正在登录…" : (mode == .signIn ? "登录" : "注册并登录"))
                        }
                        .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(Palette.accent)
                    .controlSize(.large)
                    .keyboardShortcut(.defaultAction)
                    .disabled(!canSubmit)
                    .accessibilityIdentifier("login.submit")

                    Button(mode == .signIn ? "没有账号？注册" : "已有账号？登录") {
                        task?.cancel()
                        busy = false
                        problem = nil
                        mode = mode == .signIn ? .register : .signIn
                    }
                    .buttonStyle(.borderless)
                    .accessibilityIdentifier("login.toggle")
                }
            }
            .frame(maxWidth: 380)
            .padding(.horizontal, 24)
            .padding(.vertical, 48)
            .frame(maxWidth: .infinity)
        }
        .scrollBounceBehavior(.basedOnSize)
        .background(Palette.pageBackground(dark: false).opacity(0))
        .onAppear { if username.isEmpty { focus = .username } }
        .onChange(of: app.site.origin) {
            task?.cancel()
            busy = false
            problem = nil
            password = ""
        }
        .onDisappear { task?.cancel() }
    }

    private func submit() {
        guard canSubmit else { return }
        busy = true
        problem = nil
        let name = username.trimmingCharacters(in: .whitespaces)
        let secret = password
        let registering = mode == .register
        let nick = nickname.trimmingCharacters(in: .whitespaces)
        let invite = code.trimmingCharacters(in: .whitespaces)
        task = Task {
            defer { busy = false }
            do {
                if registering {
                    try await app.register(name: name, nickname: nick, password: secret, code: invite)
                } else {
                    try await app.signIn(name: name, password: secret)
                }
            } catch is CancellationError {
            } catch {
                guard !Task.isCancelled else { return }
                problem = (error as? StudioError)?.message ?? error.localizedDescription
                focus = .password
            }
        }
    }
}
