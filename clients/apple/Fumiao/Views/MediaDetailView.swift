import AVFoundation
import AVKit
import SwiftUI

#if os(macOS)
import AppKit
#else
import Photos
import UIKit
#endif

extension View {
    /// Pushes a job or asset detail from any list in the studio.
    func mediaDestinations(_ session: StudioSession) -> some View {
        navigationDestination(for: MediaRoute.self) { route in
            MediaDetailView(session: session, route: route)
        }
    }
}

/// Plays private media with AVKit. The item only becomes playable once the server has
/// answered; the play control is offered from then on.
@MainActor
@Observable
final class PlayerModel {
    let player: AVPlayer
    private(set) var isReady = false
    private(set) var isPlaying = false
    private(set) var failure: String?
    @ObservationIgnored private var observations: [NSKeyValueObservation] = []

    init(item: AVPlayerItem) {
        player = AVPlayer(playerItem: item)
        player.actionAtItemEnd = .pause
        observations = [
            item.observe(\.status, options: [.initial, .new]) { [weak self] item, _ in
                let status = item.status
                let message = item.error?.localizedDescription
                Task { @MainActor in
                    self?.isReady = status == .readyToPlay
                    self?.failure = status == .failed ? (message ?? "无法播放") : nil
                }
            },
            player.observe(\.timeControlStatus, options: [.initial, .new]) { [weak self] player, _ in
                let playing = player.timeControlStatus != .paused
                Task { @MainActor in self?.isPlaying = playing }
            },
        ]
    }

    func toggle() {
        if isPlaying {
            player.pause()
        } else {
            if let item = player.currentItem, item.duration.isNumeric,
               CMTimeCompare(item.currentTime(), item.duration) >= 0 {
                player.seek(to: .zero)
            }
            player.play()
        }
    }

    func stop() {
        player.pause()
        observations = []
    }
}

/// A job's result or an uploaded reference, with playback, saving, sharing, favorites and
/// paging inside the list it was opened from.
struct MediaDetailView: View {
    let session: StudioSession
    let route: MediaRoute

    @State private var item: MediaItem
    @State private var player: PlayerModel?
    @State private var playerKey: String?
    @State private var saving = false
    @State private var savedURL: URL?
    @State private var exporting = false
    @State private var shareURL: URL?
    @State private var confirmsDelete = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(session: StudioSession, route: MediaRoute) {
        self.session = session
        self.route = route
        _item = State(initialValue: route.item)
    }

    private var job: Job? {
        if case let .job(id) = item { return session.snapshot?.job(id) }
        return nil
    }

    private var asset: Asset? {
        if case let .asset(id) = item { return session.snapshot?.asset(id) }
        return nil
    }

    private var mediaKey: String? {
        if let job { return job.status == .done ? job.result : nil }
        return asset?.id
    }

    private var kind: CreationKind { job?.kind ?? asset?.mediaKind ?? .image }

    private var position: Int? { route.context.firstIndex(of: item) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                stage
                    .frame(maxWidth: .infinity)
                actions
                details
            }
            .frame(maxWidth: 900, alignment: .leading)
            .padding(20)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle(job.map { "\($0.kind.title) #\($0.id)" } ?? "参考素材")
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                Button { page(-1) } label: { Label("上一个", systemImage: "chevron.up") }
                    .keyboardShortcut(.upArrow, modifiers: .command)
                    .disabled((position ?? 0) <= 0)
                    .accessibilityIdentifier("detail.previous")
                Button { page(1) } label: { Label("下一个", systemImage: "chevron.down") }
                    .keyboardShortcut(.downArrow, modifiers: .command)
                    .disabled((position ?? route.context.count) >= route.context.count - 1)
                    .accessibilityIdentifier("detail.next")
            }
        }
        .onChange(of: mediaKey, initial: true) { _, key in preparePlayer(key) }
        .onChange(of: item) { savedURL = nil }
        .onChange(of: session.snapshot?.workspaceID) { old, new in
            // Another workspace's detail must not stay on screen.
            if old != nil, old != new { player?.stop(); dismiss() }
        }
        .onDisappear { player?.stop() }
        .confirmationDialog("删除这个任务？", isPresented: $confirmsDelete, titleVisibility: .visible) {
            Button("删除", role: .destructive) {
                guard let job else { return }
                Task {
                    await session.delete(job)
                    dismiss()
                }
            }
        } message: {
            Text("删除后结果将从当前工作区的任务和资产库中移除。")
        }
        #if os(iOS)
        .sheet(item: Binding(get: { shareURL.map(SharedFile.init) }, set: { shareURL = $0?.url })) { file in
            ActivityView(url: file.url)
        }
        #endif
    }

    // MARK: - Stage

    @ViewBuilder private var stage: some View {
        if let job, job.status != .done {
            JobProgressPanel(session: session, job: job)
        } else if let key = mediaKey {
            switch kind {
            case .video, .audio:
                if let player {
                    VStack(spacing: 10) {
                        PlayerSurface(player: player.player)
                            .aspectRatio(kind == .audio ? 3 : (job?.aspect ?? (16.0 / 9.0)), contentMode: .fit)
                            .frame(maxHeight: kind == .audio ? 140 : 560)
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .accessibilityIdentifier("result.player")
                        if let failure = player.failure {
                            Label(failure, systemImage: "exclamationmark.triangle")
                                .font(.footnote)
                                .foregroundStyle(.red)
                        }
                    }
                } else {
                    ProgressView().frame(height: 240)
                }
            case .image:
                FullImage(media: session.media, key: key)
                    .frame(maxHeight: 620)
            }
        }
    }

    // MARK: - Actions

    private var actions: some View {
        HStack(spacing: 10) {
            if let player, player.isReady {
                Button {
                    player.toggle()
                } label: {
                    Label(player.isPlaying ? "暂停" : "播放", systemImage: player.isPlaying ? "pause.fill" : "play.fill")
                        .frame(minWidth: 72)
                }
                .buttonStyle(.borderedProminent)
                .tint(Palette.accent)
                .keyboardShortcut(.space, modifiers: [])
                .accessibilityIdentifier(player.isPlaying ? "player.pause" : "player.play")
            }
            if let key = mediaKey {
                Button {
                    save(key)
                } label: {
                    HStack(spacing: 6) {
                        if saving { ProgressView().controlSize(.small) }
                        Label(Self.saveTitle, systemImage: "square.and.arrow.down")
                    }
                }
                .disabled(saving)
                .accessibilityIdentifier("result.save")
                Button {
                    share(key)
                } label: {
                    HStack(spacing: 6) {
                        if exporting { ProgressView().controlSize(.small) }
                        Label("分享", systemImage: "square.and.arrow.up")
                    }
                }
                .disabled(exporting)
                .accessibilityIdentifier("result.share")
                Button {
                    Task { await session.setFavorite(item, !session.isFavorite(item)) }
                } label: {
                    Label(session.isFavorite(item) ? "已收藏" : "收藏", systemImage: session.isFavorite(item) ? "star.fill" : "star")
                }
                .accessibilityIdentifier("result.favorite")
                .accessibilityValue(session.isFavorite(item) ? "已收藏" : "未收藏")
            }
            if let job, session.snapshot?.canWithdraw(job) == true {
                Button {
                    Task { await session.withdraw(job) }
                } label: {
                    Label("撤回排队", systemImage: "arrow.uturn.backward.circle")
                }
                .keyboardShortcut(".", modifiers: .command)
                .disabled(session.busyJobs.contains(job.id))
                .help("撤回尚未开始的任务，退回冻结的积分")
                .accessibilityIdentifier("job.withdraw")
            }
            if let job {
                Menu {
                    JobActions(session: session, job: job)
                } label: {
                    Label("更多", systemImage: "ellipsis.circle")
                }
                .fixedSize()
                .accessibilityIdentifier("result.more")
            }
            Spacer(minLength: 0)
        }
        .buttonStyle(.bordered)
        .overlay(alignment: .bottomLeading) {
            if let savedURL {
                savedConfirmation(savedURL)
                    .offset(y: 34)
                    .transition(Motion.reveal(from: .top, reduceMotion: reduceMotion))
            }
        }
        .padding(.bottom, savedURL == nil ? 0 : 30)
        .animation(Motion.enter(reduceMotion: reduceMotion), value: savedURL)
    }

    private func savedConfirmation(_ url: URL) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
            Text(Self.savedTitle(url))
            #if os(macOS)
            Button("在访达中显示") { NSWorkspace.shared.activateFileViewerSelecting([url]) }
                .buttonStyle(.borderless)
            #else
            if kind == .video || kind == .image {
                Button("存储到照片") { saveToPhotos(url) }
                    .buttonStyle(.borderless)
                    .accessibilityIdentifier("result.savePhotos")
            }
            #endif
        }
        .font(.footnote)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("result.saved")
    }

    #if os(macOS)
    private static let saveTitle = "存储到“下载”"
    #else
    private static let saveTitle = "存储到“文件”"
    #endif

    private static func savedTitle(_ url: URL) -> String {
        #if os(macOS)
        "已存入“下载”：\(url.lastPathComponent)"
        #else
        "已存入“文件” › 弗淼 › 下载：\(url.lastPathComponent)"
        #endif
    }

    private func save(_ key: String) {
        saving = true
        Task {
            defer { saving = false }
            do {
                let exported = try await session.media.export(key)
                let directory = try SavedFiles.directory()
                let destination = FileNames.unique(in: directory, for: exported.lastPathComponent)
                try FileManager.default.copyItem(at: exported, to: destination)
                try? FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: destination.path)
                savedURL = destination
                AccessibilityNotification.Announcement("已保存 \(destination.lastPathComponent)").post()
            } catch {
                session.report(error, title: "没有保存")
            }
        }
    }

    private func share(_ key: String) {
        exporting = true
        Task {
            defer { exporting = false }
            do {
                let exported = try await session.media.export(key)
                #if os(macOS)
                SharePicker.show(exported)
                #else
                shareURL = exported
                #endif
            } catch {
                session.report(error, title: "无法分享")
            }
        }
    }

    #if os(iOS)
    private func saveToPhotos(_ url: URL) {
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else {
                Task { @MainActor in
                    session.post(Notice(style: .warning, title: "没有存储到照片的权限",
                                        message: "可以在“设置” › 弗淼中允许添加照片。", lifetime: 6))
                }
                return
            }
            PHPhotoLibrary.shared().performChanges {
                if kind == .video {
                    PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: url)
                } else {
                    PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: url)
                }
            } completionHandler: { success, error in
                Task { @MainActor in
                    if success {
                        session.post(Notice(style: .success, title: "已存储到照片", lifetime: 3))
                    } else {
                        session.post(Notice(style: .failure, title: "没有存储到照片",
                                            message: error?.localizedDescription, lifetime: 6))
                    }
                }
            }
        }
    }
    #endif

    // MARK: - Details

    @ViewBuilder private var details: some View {
        if let job {
            VStack(alignment: .leading, spacing: 10) {
                Text(job.prompt)
                    .font(.body)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("result.prompt")
                Grid(alignment: .leading, horizontalSpacing: 14, verticalSpacing: 6) {
                    row("模型", session.snapshot?.label(for: job.model) ?? job.model)
                    row("状态", job.status.title)
                    if let width = job.width, let height = job.height { row("尺寸", "\(width) × \(height)") }
                    if let seconds = job.seconds, job.kind != .image { row("时长", "\(seconds) 秒") }
                    if let ratio = job.ratio, job.kind != .audio { row("比例", ratio) }
                    row("创建", job.created.formatted(date: .abbreviated, time: .shortened))
                    if !job.author.isEmpty { row("作者", job.author) }
                    if !job.note.isEmpty { row("说明", job.note) }
                }
                .font(.footnote)
            }
        } else if let asset {
            Grid(alignment: .leading, horizontalSpacing: 14, verticalSpacing: 6) {
                row("文件", asset.name.nonEmpty ?? asset.id)
                if asset.width > 0 { row("尺寸", "\(asset.width) × \(asset.height)") }
                if asset.seconds > 0 { row("时长", String(format: "%.1f 秒", asset.seconds)) }
            }
            .font(.footnote)
        }
    }

    private func row(_ title: String, _ value: String) -> some View {
        GridRow {
            Text(title).foregroundStyle(.secondary)
            Text(value).textSelection(.enabled)
        }
    }

    private func page(_ step: Int) {
        guard let position else { return }
        let next = position + step
        guard route.context.indices.contains(next) else { return }
        player?.stop()
        item = route.context[next]
    }

    private func preparePlayer(_ key: String?) {
        guard key != playerKey else { return }
        player?.stop()
        player = nil
        playerKey = key
        guard let key, kind == .video || kind == .audio, let item = session.media.playerItem(key) else { return }
        player = PlayerModel(item: item)
    }
}

/// The system player with its own controls, full screen and picture in picture.
#if os(macOS)
private struct PlayerSurface: NSViewRepresentable {
    let player: AVPlayer

    func makeNSView(context: Context) -> AVPlayerView {
        let view = AVPlayerView()
        view.player = player
        view.controlsStyle = .inline
        view.showsFullScreenToggleButton = true
        view.allowsPictureInPicturePlayback = true
        return view
    }

    func updateNSView(_ view: AVPlayerView, context: Context) {
        if view.player !== player { view.player = player }
    }
}
#else
private struct PlayerSurface: UIViewControllerRepresentable {
    let player: AVPlayer

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let controller = AVPlayerViewController()
        controller.player = player
        controller.allowsPictureInPicturePlayback = true
        controller.entersFullScreenWhenPlaybackBegins = false
        return controller
    }

    func updateUIViewController(_ controller: AVPlayerViewController, context: Context) {
        if controller.player !== player { controller.player = player }
    }
}
#endif

/// Queue position, progress, failure reason and the way back, for a job without a result yet.
private struct JobProgressPanel: View {
    let session: StudioSession
    let job: Job

    var body: some View {
        VStack(spacing: 14) {
            switch job.status {
            case .queued, .running, .uncertain:
                ProgressView()
                    .controlSize(.large)
                StatusBadge(job: job)
                    .font(.headline)
                Text(job.status == .queued ? "可以离开这个页面，完成后会提醒你。" : "已开始生成，完成后会提醒你。")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            case .failed, .cancelled:
                Image(systemName: job.status == .failed ? "exclamationmark.triangle" : "stop.circle")
                    .font(.largeTitle)
                    .foregroundStyle(job.status == .failed ? Color.red : Color.secondary)
                Text(job.status == .failed ? "生成失败" : "已取消")
                    .font(.headline)
                Text(job.note.nonEmpty ?? "冻结的积分已退回。")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                HStack {
                    Button("修改后重新生成") { session.edit(job) }
                        .accessibilityIdentifier("job.edit")
                    Button("再次生成") { Task { await session.prepareRetry(job) } }
                        .buttonStyle(.borderedProminent)
                        .tint(Palette.accent)
                        .disabled(session.busyJobs.contains(job.id))
                        .accessibilityIdentifier("job.retry")
                }
            case .done:
                EmptyView()
            }
        }
        .frame(maxWidth: .infinity, minHeight: 260)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("job.progress")
    }
}

private struct FullImage: View {
    let media: MediaLibrary
    let key: String
    @State private var image: PlatformImage?

    var body: some View {
        Group {
            if let image {
                #if os(macOS)
                Image(nsImage: image).resizable().scaledToFit()
                #else
                Image(uiImage: image).resizable().scaledToFit()
                #endif
            } else {
                ProgressView().frame(height: 240)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .accessibilityLabel("生成的图片")
        .accessibilityIdentifier("result.image")
        .task(id: key) { image = await media.image(key, variant: .original, maxPixel: 2400) }
    }
}

/// Where saved results go: Downloads on the Mac, the app's Downloads folder in Files on
/// iPhone and iPad.
enum SavedFiles {
    static func directory() throws -> URL {
        let fileManager = FileManager.default
        #if os(macOS)
        guard let downloads = fileManager.urls(for: .downloadsDirectory, in: .userDomainMask).first else {
            throw CocoaError(.fileNoSuchFile)
        }
        return downloads
        #else
        let documents = try fileManager.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        let downloads = documents.appendingPathComponent("下载", isDirectory: true)
        try fileManager.createDirectory(at: downloads, withIntermediateDirectories: true)
        return downloads
        #endif
    }
}

#if os(macOS)
@MainActor
enum SharePicker {
    static func show(_ url: URL) {
        guard let window = NSApp.keyWindow, let view = window.contentView else { return }
        let picker = NSSharingServicePicker(items: [url])
        let anchor = NSRect(x: view.bounds.midX - 1, y: view.bounds.maxY - 80, width: 2, height: 2)
        picker.show(relativeTo: anchor, of: view, preferredEdge: .minY)
    }
}
#else
private struct SharedFile: Identifiable {
    let url: URL
    var id: URL { url }
}

private struct ActivityView: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [url], applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
#endif
