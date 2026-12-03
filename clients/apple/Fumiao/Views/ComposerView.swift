import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The native composer: type, model, prompt, references and parameters, with the quote and
/// the generate button always within reach.
struct ComposerView: View {
    @Bindable var session: StudioSession
    let navigation: StudioNavigation

    @State private var photoItems: [PhotosPickerItem] = []
    @State private var framePhotos: [PhotosPickerItem] = []
    @State private var framePick: FrameSlot?
    @State private var importsFiles = false
    @State private var dropTargeted = false
    @FocusState private var promptFocused: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Group {
            if let snapshot = session.snapshot {
                composer(snapshot)
            } else if let error = session.loadError {
                LoadFailureView(error: error) { Task { await session.refresh() } }
            } else {
                ProgressView("正在载入工作台")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .navigationTitle("创作")
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            #if os(iOS)
            ToolbarItem(placement: .topBarLeading) { WorkspaceMenu(session: session) }
            #endif
        }
    }

    private func composer(_ snapshot: StudioSnapshot) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                let kinds = CreationKind.allCases.filter { !snapshot.openingModels(for: $0).isEmpty || $0 == session.draft.kind }
                if kinds.count > 1 {
                    Picker("创作类型", selection: Binding(get: { session.draft.kind }, set: { session.setKind($0) })) {
                        ForEach(kinds) { kind in
                            Label(kind.title, systemImage: kind.symbol).tag(kind)
                        }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    .accessibilityIdentifier("composer.kind")
                }

                modelPicker(snapshot)
                if let backup = session.draftBackup {
                    BackupBar(backup: backup, restore: session.restoreBackup, discard: session.discardBackup)
                        .transition(Motion.reveal(from: .top, reduceMotion: reduceMotion))
                }
                promptEditor
                if session.draft.kind == .audio {
                    TextField("声音描述（选填），例如：温柔的女声，语速稍慢", text: Binding(
                        get: { session.draft.voiceDescription },
                        set: { value in session.update { $0.voiceDescription = String(value.prefix(300)) } }))
                        .textFieldStyle(.roundedBorder)
                        .accessibilityIdentifier("composer.voice")
                }
                if session.draft.usesReferenceMode, (snapshot.forms[session.draft.model]?.referenceModes.count ?? 0) > 1 {
                    Picker("参考方式", selection: Binding(get: { session.draft.h3Mode }, set: { session.setH3Mode($0) })) {
                        Text("参考素材").tag("reference")
                        Text("首尾帧").tag("frames")
                    }
                    .pickerStyle(.segmented)
                    .accessibilityIdentifier("composer.referenceMode")
                }
                if session.draft.usesFrames {
                    FrameSlots(session: session, snapshot: snapshot, photoItems: $framePhotos, framePick: $framePick)
                } else if session.acceptsReferences || !session.draft.refs.isEmpty {
                    references(snapshot)
                }
                if snapshot.flowSpec(session.draft.model)?.mode == "extend" {
                    FlowSourcePicker(session: session, snapshot: snapshot)
                }
                ParameterFields(session: session, snapshot: snapshot)
                RecentJobs(session: session, navigation: navigation)
            }
            .frame(maxWidth: 720, alignment: .leading)
            .padding(.horizontal, 20)
            .padding(.vertical, 18)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            SubmitBar(session: session)
        }
        .dropDestination(for: URL.self) { urls, _ in
            importFiles(urls)
            return !urls.isEmpty
        } isTargeted: { dropTargeted = $0 }
        .overlay {
            if dropTargeted {
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .strokeBorder(Palette.accent, style: StrokeStyle(lineWidth: 2, dash: [8, 6]))
                    .padding(8)
                    .allowsHitTesting(false)
                    .transition(.opacity)
            }
        }
        .animation(Motion.feedback(reduceMotion: reduceMotion), value: dropTargeted)
        .fileImporter(isPresented: $importsFiles, allowedContentTypes: [.image, .movie, .audio], allowsMultipleSelection: true) { result in
            if case let .success(urls) = result { importFiles(urls) }
        }
        .onChange(of: photoItems) { _, items in
            guard !items.isEmpty else { return }
            photoItems = []
            importPhotos(items)
        }
        .onChange(of: navigation.promptFocusRequest) { _, request in
            if request != nil { promptFocused = true }
        }
        .onChange(of: framePhotos) { _, items in
            guard let item = items.first else { return }
            framePhotos = []
            importPhotos([item], frame: framePick ?? .first)
        }
        #if os(iOS)
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                PhotosPicker(selection: $photoItems, maxSelectionCount: 9, matching: .any(of: [.images, .videos])) {
                    Image(systemName: "photo.on.rectangle")
                }
                .disabled(!session.acceptsReferences)
                .accessibilityLabel("添加参考照片")
                Spacer()
                if let price = session.price { Text(price.label).font(.footnote).monospacedDigit() }
                Button("生成") {
                    promptFocused = false
                    Task { await session.submit() }
                }
                .disabled(session.blocker != nil || session.isSubmitting)
                Button {
                    promptFocused = false
                } label: {
                    Image(systemName: "keyboard.chevron.compact.down")
                }
                .accessibilityLabel("收起键盘")
            }
        }
        #endif
    }

    private func modelPicker(_ snapshot: StudioSnapshot) -> some View {
        let models = snapshot.openingModels(for: session.draft.kind)
        let current = session.draft.model
        return LabeledContent("模型") {
            if models.isEmpty {
                Text("暂无可用模型").foregroundStyle(.secondary)
            } else if models == [current] {
                Text(snapshot.label(for: current))
                    .accessibilityIdentifier("composer.model")
            } else {
                Picker("模型", selection: Binding(get: { current }, set: { session.setModel($0) })) {
                    if !models.contains(current) {
                        Text(snapshot.label(for: current).nonEmpty ?? "未选择").tag(current)
                    }
                    ForEach(models, id: \.self) { model in
                        Text(snapshot.label(for: model)).tag(model)
                    }
                }
                .labelsHidden()
                .pickerStyle(.menu)
                .fixedSize()
                .accessibilityIdentifier("composer.model")
            }
        }
    }

    private var promptEditor: some View {
        VStack(alignment: .leading, spacing: 6) {
            ZStack(alignment: .topLeading) {
                TextEditor(text: Binding(get: { session.draft.prompt }, set: { session.setPrompt($0) }))
                    .font(.body)
                    .scrollContentBackground(.hidden)
                    .focused($promptFocused)
                    .frame(minHeight: 140, maxHeight: 320)
                    .padding(8)
                    .accessibilityLabel(session.draft.kind == .audio ? "要朗读的文字" : "提示词")
                    .accessibilityIdentifier("composer.prompt")
                if session.draft.prompt.isEmpty {
                    Text(session.draft.kind == .audio ? "输入要朗读的文字" : "描述你想生成的画面、主体和镜头")
                        .foregroundStyle(.tertiary)
                        .padding(.horizontal, 13)
                        .padding(.vertical, 16)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
            .background(Palette.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(promptFocused ? Palette.accent : Palette.line, lineWidth: promptFocused ? 1.5 : 1)
            }
            .animation(Motion.feedback(reduceMotion: reduceMotion), value: promptFocused)
            HStack {
                if session.draft.parent != nil {
                    Label("基于已有作品修改", systemImage: "arrow.uturn.backward")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Button("改为新作品") { session.update { $0.parent = nil } }
                        .font(.caption)
                        .buttonStyle(.borderless)
                }
                Spacer()
                let count = session.draft.prompt.count
                Text("\(count) / \(session.draft.kind.promptLimit)")
                    .font(.caption)
                    .monospacedDigit()
                    .foregroundStyle(count > session.draft.kind.promptLimit ? Color.red : Color.secondary)
                    .accessibilityLabel("已输入 \(count) 字，上限 \(session.draft.kind.promptLimit) 字")
            }
        }
    }

    private func references(_ snapshot: StudioSnapshot) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("参考素材").font(.subheadline.weight(.semibold))
                Spacer()
                PhotosPicker(selection: $photoItems, maxSelectionCount: 9, matching: .any(of: [.images, .videos])) {
                    Label("照片", systemImage: "photo.on.rectangle")
                }
                .accessibilityIdentifier("composer.photos")
                Button {
                    importsFiles = true
                } label: {
                    Label("文件", systemImage: "folder")
                }
                .accessibilityIdentifier("composer.files")
            }
            .buttonStyle(.borderless)
            .disabled(!session.acceptsReferences)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    ForEach(session.draft.refs, id: \.self) { id in
                        ReferenceChip(session: session, id: id, asset: snapshot.asset(id))
                            .transition(.scale(scale: 0.96).combined(with: .opacity))
                    }
                    ForEach(session.uploads) { upload in
                        VStack(spacing: 6) {
                            ProgressView()
                            Text(upload.name).font(.caption2).lineLimit(1)
                        }
                        .frame(width: 84, height: 84)
                        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .accessibilityElement(children: .combine)
                        .accessibilityLabel("正在上传 \(upload.name)")
                    }
                    if session.draft.refs.isEmpty && session.uploads.isEmpty {
                        Text(session.acceptsReferences ? "从照片或文件添加，也可以把文件拖到这里" : "当前模型不使用参考素材")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .frame(height: 44)
                    }
                }
                .animation(Motion.enter(reduceMotion: reduceMotion), value: session.draft.refs)
            }
        }
    }

    private func importPhotos(_ items: [PhotosPickerItem], frame: FrameSlot? = nil) {
        // Photos from iCloud can take a while; they belong to where they were picked.
        let context = session.importContext()
        for item in items {
            Task {
                guard let data = try? await item.loadTransferable(type: Data.self) else {
                    return session.post(Notice(style: .failure, title: "无法读取所选照片", lifetime: 5))
                }
                let type = item.supportedContentTypes.first { $0.conforms(to: .image) || $0.conforms(to: .movie) } ?? .jpeg
                let ext = type.preferredFilenameExtension ?? "jpg"
                await session.upload(data, filename: "photo-\(UUID().uuidString.prefix(6)).\(ext)",
                                     mime: type.preferredMIMEType ?? "image/jpeg", frame: frame, context: context)
            }
        }
    }

    private func importFiles(_ urls: [URL]) {
        let context = session.importContext()
        for url in urls {
            Task {
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                guard let data = try? Data(contentsOf: url) else {
                    return session.post(Notice(style: .failure, title: "无法读取 \(url.lastPathComponent)", lifetime: 5))
                }
                let type = UTType(filenameExtension: url.pathExtension) ?? .data
                await session.upload(data, filename: url.lastPathComponent, mime: type.preferredMIMEType ?? "application/octet-stream",
                                     context: context)
            }
        }
    }
}

private struct ReferenceChip: View {
    let session: StudioSession
    let id: String
    let asset: Asset?

    var body: some View {
        ZStack(alignment: .topTrailing) {
            MediaThumbnail(media: session.media, key: id, variant: asset?.mediaKind == .video ? .poster : .thumb,
                           kind: asset?.mediaKind ?? .image)
                .frame(width: 84, height: 84)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            Button {
                session.removeReference(id)
            } label: {
                Image(systemName: "xmark.circle.fill")
                    .symbolRenderingMode(.palette)
                    .foregroundStyle(.white, .black.opacity(0.55))
                    .font(.title3)
                    .padding(4)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("移除参考素材")
            .accessibilityIdentifier("composer.reference.remove.\(id)")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("composer.reference.\(id)")
    }
}

/// Price, what is still missing, and the generate button. Pinned to the bottom so it can be
/// reached with one hand.
struct SubmitBar: View {
    @Bindable var session: StudioSession
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var accepted = 0

    var body: some View {
        let blocker = session.blocker
        VStack(spacing: 0) {
            Divider()
            HStack(spacing: 14) {
                VStack(alignment: .leading, spacing: 2) {
                    if let price = session.price {
                        Text(price.label)
                            .font(.subheadline.weight(.semibold))
                            .monospacedDigit()
                            .contentTransition(.numericText())
                            .accessibilityIdentifier("composer.price")
                    }
                    if let message = session.submitError ?? blocker {
                        Text(message)
                            .font(.caption)
                            .foregroundStyle(session.submitError == nil ? Color.secondary : Color.red)
                            .lineLimit(2)
                            .accessibilityIdentifier("composer.status")
                    } else if let snapshot = session.snapshot {
                        Text("在“\(snapshot.workspace?.name ?? "当前空间")”生成 · 可用 \(PriceState.format(snapshot.credits.available)) 积分")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .monospacedDigit()
                    }
                }
                .animation(Motion.feedback(reduceMotion: reduceMotion), value: blocker)
                Spacer(minLength: 8)
                Button {
                    Task {
                        await session.submit()
                        if session.submitError == nil { accepted += 1 }
                    }
                } label: {
                    HStack(spacing: 8) {
                        if session.isSubmitting { ProgressView().controlSize(.small) }
                        Text(session.isSubmitting ? "提交中" : "生成")
                    }
                    .frame(minWidth: 96)
                }
                .buttonStyle(.borderedProminent)
                .tint(Palette.accent)
                .controlSize(.large)
                .keyboardShortcut(.return, modifiers: .command)
                .disabled(blocker != nil || session.isSubmitting)
                .accessibilityHint(blocker ?? "在“\(session.snapshot?.workspace?.name ?? "当前空间")”生成，\(session.price?.label ?? "")")
                .accessibilityIdentifier("composer.submit")
                #if os(iOS)
                .sensoryFeedback(.success, trigger: accepted)
                #endif
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
        }
        .background(.bar)
    }
}

/// The latest jobs right under the composer, so a submission shows up where it was made.
private struct RecentJobs: View {
    let session: StudioSession
    let navigation: StudioNavigation
    #if os(iOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    #endif

    /// On iPhone this is the way to the task list besides the tab bar.
    private var allTasksIdentifier: String {
        #if os(iOS)
        sizeClass == .compact ? "nav.tasks" : "composer.allTasks"
        #else
        "composer.allTasks"
        #endif
    }

    var body: some View {
        let jobs = Array((session.snapshot?.jobs ?? []).sorted { $0.created > $1.created }.prefix(5))
        if !jobs.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("最近任务").font(.subheadline.weight(.semibold))
                    Spacer()
                    Button("全部任务") { navigation.show(.tasks) }
                        .buttonStyle(.borderless)
                        .font(.footnote)
                        .accessibilityIdentifier(allTasksIdentifier)
                }
                VStack(spacing: 8) {
                    ForEach(jobs) { job in
                        JobRow(session: session, job: job) {
                            navigation.open(MediaRoute(item: .job(job.id), context: jobs.map { .job($0.id) }), in: .create)
                        }
                    }
                }
            }
            .padding(.top, 8)
        }
    }
}


/// Undo for a history version or image-to-video that replaced the draft.
private struct BackupBar: View {
    let backup: Draft
    let restore: () -> Void
    let discard: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "arrow.uturn.backward.circle")
                .foregroundStyle(Palette.accent)
                .accessibilityHidden(true)
            Text(backup.prompt.isEmpty ? "原来的草稿已暂存" : "原草稿已暂存：\(StudioSession.excerpt(backup.prompt))")
                .font(.footnote)
                .lineLimit(1)
            Spacer(minLength: 8)
            Button("恢复刚才草稿", action: restore)
                .font(.footnote.weight(.semibold))
                .accessibilityIdentifier("draft.restore")
            Button {
                discard()
            } label: {
                Image(systemName: "xmark")
                    .font(.caption.weight(.semibold))
            }
            .accessibilityLabel("不再保留原草稿")
        }
        .buttonStyle(.borderless)
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Palette.line) }
    }
}

/// First and last frame for models that animate between two images.
private struct FrameSlots: View {
    let session: StudioSession
    let snapshot: StudioSnapshot
    @Binding var photoItems: [PhotosPickerItem]
    @Binding var framePick: FrameSlot?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("首尾帧").font(.subheadline.weight(.semibold))
            HStack(spacing: 14) {
                slot("首帧", id: session.draft.firstFrame, slot: .first)
                Image(systemName: "arrow.right").foregroundStyle(.tertiary).accessibilityHidden(true)
                slot("尾帧（选填）", id: session.draft.lastFrame, slot: .last)
            }
            Text("两张图片需要相同的宽高比。")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    private func slot(_ title: String, id: String?, slot: FrameSlot) -> some View {
        VStack(spacing: 6) {
            ZStack(alignment: .topTrailing) {
                MediaThumbnail(media: session.media, key: id, variant: .thumb, kind: .image)
                    .frame(width: 112, height: 84)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                if id != nil {
                    Button {
                        session.clearFrame(last: slot == .last)
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .symbolRenderingMode(.palette)
                            .foregroundStyle(.white, .black.opacity(0.55))
                            .padding(4)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("移除\(title)")
                }
            }
            Menu {
                let images = snapshot.assets.filter { $0.mediaKind == .image }.prefix(12)
                if !images.isEmpty {
                    Section("最近上传") {
                        ForEach(Array(images), id: \.id) { asset in
                            Button(asset.name.nonEmpty ?? asset.id.prefix(8).description) {
                                session.assignFrame(asset.id, last: slot == .last)
                            }
                        }
                    }
                }
                let results = snapshot.jobs.filter { $0.kind == .image && $0.status == .done && $0.result != nil }.prefix(12)
                if !results.isEmpty {
                    Section("生成的图片") {
                        ForEach(Array(results), id: \.id) { job in
                            Button(StudioSession.excerpt(job.prompt).nonEmpty ?? "#\(job.id)") {
                                session.assignFrame(job.result!, last: slot == .last)
                            }
                        }
                    }
                }
            } label: {
                Text(id == nil ? "选择\(title)" : "更换\(title)").font(.caption)
            }
            .menuStyle(.borderlessButton)
            .fixedSize()
            .accessibilityIdentifier(slot == .first ? "composer.frame.first" : "composer.frame.last")
            PhotosPicker(selection: Binding(get: { photoItems }, set: { items in framePick = slot; photoItems = items }),
                         maxSelectionCount: 1, matching: .images) {
                Label("照片", systemImage: "photo")
                    .font(.caption)
            }
            .buttonStyle(.borderless)
            .accessibilityIdentifier(slot == .first ? "composer.frame.first.photo" : "composer.frame.last.photo")
        }
    }
}

/// The earlier video a continuation model extends.
private struct FlowSourcePicker: View {
    let session: StudioSession
    let snapshot: StudioSnapshot

    var body: some View {
        let sources = snapshot.jobs.filter { $0.kind == .video && $0.status == .done && snapshot.flowSpec($0.model) != nil }
            .sorted { $0.created > $1.created }
        LabeledContent("来源视频") {
            if sources.isEmpty {
                Text("还没有可以续写的视频").foregroundStyle(.secondary)
            } else {
                Picker("来源视频", selection: Binding(get: { session.draft.flowSourceJob }, set: { session.setFlowSource($0) })) {
                    Text("请选择").tag(Int?.none)
                    ForEach(sources) { job in
                        Text("#\(job.id) \(StudioSession.excerpt(job.prompt))").tag(Int?.some(job.id))
                    }
                }
                .labelsHidden()
                .pickerStyle(.menu)
                .fixedSize()
                .accessibilityIdentifier("composer.flowSource")
            }
        }
    }
}
