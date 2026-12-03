import SwiftUI

/// What the library shows. Kept per window, so returning from a detail restores it.
struct LibraryFilter: Equatable {
    enum Scope: String, CaseIterable, Identifiable {
        case videos, images, audio, favorites, uploads

        var id: String { rawValue }

        var title: String {
            switch self {
            case .videos: "视频"
            case .images: "图片"
            case .audio: "音频"
            case .favorites: "收藏"
            case .uploads: "参考素材"
            }
        }

        var symbol: String {
            switch self {
            case .videos: "film"
            case .images: "photo"
            case .audio: "waveform"
            case .favorites: "star"
            case .uploads: "tray.and.arrow.up"
            }
        }
    }

    var scope = Scope.videos
    var query = ""
}

/// One tile in the library: a finished job's result or an uploaded reference.
struct LibraryEntry: Identifiable, Hashable {
    let item: MediaItem
    let key: String
    let kind: CreationKind
    let title: String
    let created: Date
    let aspect: Double?

    var id: String { key }
}

extension StudioSession {
    func libraryEntries(_ filter: LibraryFilter) -> [LibraryEntry] {
        guard let snapshot else { return [] }
        let results = snapshot.jobs.filter { $0.status == .done && $0.result != nil }.map { job in
            LibraryEntry(item: .job(job.id), key: job.result!, kind: job.kind, title: job.prompt, created: job.created,
                         aspect: job.aspect)
        }
        let uploads = snapshot.assets.map { asset in
            LibraryEntry(item: .asset(asset.id), key: asset.id, kind: asset.mediaKind,
                         title: asset.name.nonEmpty ?? "参考素材", created: asset.created ?? .distantPast,
                         aspect: asset.width > 0 && asset.height > 0 ? Double(asset.width) / Double(asset.height) : nil)
        }
        var entries: [LibraryEntry]
        switch filter.scope {
        case .videos: entries = results.filter { $0.kind == .video }
        case .images: entries = results.filter { $0.kind == .image }
        case .audio: entries = results.filter { $0.kind == .audio }
        case .favorites: entries = (results + uploads).filter { snapshot.favorites.contains(StudioSession.libraryKey($0.item)) }
        case .uploads: entries = uploads
        }
        let query = filter.query.trimmingCharacters(in: .whitespaces)
        if !query.isEmpty { entries = entries.filter { $0.title.localizedCaseInsensitiveContains(query) } }
        return entries.sorted { $0.created > $1.created }
    }
}

/// Results and uploads of the workspace, filtered by type and favorites.
struct LibraryView: View {
    @Bindable var session: StudioSession
    @Bindable var navigation: StudioNavigation

    var body: some View {
        let entries = session.libraryEntries(navigation.library)
        Group {
            if session.snapshot == nil {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if entries.isEmpty {
                ContentUnavailableView(emptyTitle, systemImage: navigation.library.scope.symbol,
                                       description: Text(emptyMessage))
            } else {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 150, maximum: 240), spacing: 12)], spacing: 12) {
                        ForEach(entries) { entry in
                            LibraryTile(session: session, entry: entry) {
                                navigation.open(MediaRoute(item: entry.item, context: entries.map(\.item)), in: .library)
                            }
                        }
                    }
                    .padding(16)
                }
                .refreshable { await session.refresh() }
            }
        }
        .navigationTitle(navigation.library.scope.title)
        .searchable(text: $navigation.library.query, prompt: "搜索提示词或文件名")
        .toolbar {
            ToolbarItem(placement: .principal) {
                Picker("类型", selection: $navigation.library.scope) {
                    ForEach(LibraryFilter.Scope.allCases) { Label($0.title, systemImage: $0.symbol).tag($0) }
                }
                .pickerStyle(.segmented)
                .fixedSize()
                .accessibilityIdentifier("library.scope")
            }
        }
    }

    private var emptyTitle: String {
        navigation.library.query.isEmpty ? "还没有\(navigation.library.scope.title)" : "没有找到匹配的内容"
    }

    private var emptyMessage: String {
        switch navigation.library.scope {
        case .favorites: "在详情里点星标，常用的作品会集中在这里。"
        case .uploads: "在创作时添加的参考图片、视频和音频会保存在这里。"
        default: "生成完成的作品会出现在这里。"
        }
    }
}

private struct LibraryTile: View {
    let session: StudioSession
    let entry: LibraryEntry
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            VStack(alignment: .leading, spacing: 6) {
                MediaThumbnail(media: session.media, key: entry.key,
                               variant: entry.kind == .image ? .thumb : (entry.kind == .video ? .poster : .original),
                               kind: entry.kind)
                    .aspectRatio(1, contentMode: .fit)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(alignment: .topTrailing) {
                        if session.isFavorite(entry.item) {
                            Image(systemName: "star.fill")
                                .font(.caption)
                                .foregroundStyle(.yellow)
                                .padding(6)
                                .background(.ultraThinMaterial, in: Circle())
                                .padding(6)
                                .accessibilityHidden(true)
                        }
                    }
                Text(entry.title)
                    .font(.caption)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                    .foregroundStyle(.primary)
            }
        }
        .buttonStyle(PressableStyle())
        .accessibilityLabel("\(entry.kind.title)：\(entry.title)\(session.isFavorite(entry.item) ? "，已收藏" : "")")
        .accessibilityIdentifier("result.\(entry.key)")
        .accessibilityAction(named: session.isFavorite(entry.item) ? "取消收藏" : "收藏") {
            Task { await session.setFavorite(entry.item, !session.isFavorite(entry.item)) }
        }
        .contextMenu {
            Button(session.isFavorite(entry.item) ? "取消收藏" : "收藏",
                   systemImage: session.isFavorite(entry.item) ? "star.slash" : "star") {
                Task { await session.setFavorite(entry.item, !session.isFavorite(entry.item)) }
            }
        }
    }
}

/// A private thumbnail, poster or placeholder.
struct MediaThumbnail: View {
    let media: MediaLibrary
    let key: String?
    let variant: MediaLibrary.Variant
    let kind: CreationKind
    @State private var image: PlatformImage?

    var body: some View {
        ZStack {
            Rectangle().fill(Palette.line.opacity(0.6))
            if let image {
                #if os(macOS)
                Image(nsImage: image).resizable().scaledToFill()
                #else
                Image(uiImage: image).resizable().scaledToFill()
                #endif
            } else {
                Image(systemName: kind.symbol)
                    .font(.title3)
                    .foregroundStyle(.secondary)
            }
        }
        .clipped()
        .accessibilityHidden(true)
        .task(id: "\(key ?? "")|\(media.revision)") {
            guard let key, kind != .audio || variant != .original else { image = nil; return }
            if let cached = media.cachedImage(key, variant: variant) { image = cached; return }
            image = await media.image(key, variant: variant)
        }
    }
}

/// When the workspace could not be loaded.
struct LoadFailureView: View {
    let error: StudioError
    let retry: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label("工作台没有载入", systemImage: "exclamationmark.icloud")
        } description: {
            Text(error.message)
        } actions: {
            Button("重试", action: retry)
                .buttonStyle(.borderedProminent)
                .tint(Palette.accent)
                .accessibilityIdentifier("state.retry")
        }
    }
}
