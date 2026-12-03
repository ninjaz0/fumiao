import SwiftUI

enum TaskFilter: String, CaseIterable, Identifiable {
    case all, active, done, failed

    var id: String { rawValue }

    var title: String {
        switch self {
        case .all: "全部"
        case .active: "进行中"
        case .done: "已完成"
        case .failed: "失败/取消"
        }
    }

    func includes(_ job: Job) -> Bool {
        switch self {
        case .all: true
        case .active: job.status.isActive
        case .done: job.status == .done
        case .failed: job.status == .failed || job.status == .cancelled
        }
    }

    @MainActor
    func items(_ session: StudioSession) -> [MediaItem] {
        jobs(session).map { .job($0.id) }
    }

    @MainActor
    func jobs(_ session: StudioSession) -> [Job] {
        (session.snapshot?.jobs ?? []).filter(includes).sorted { $0.created > $1.created }
    }
}

/// Every job in the workspace with live status, cancel and retry.
struct TasksView: View {
    @Bindable var session: StudioSession
    let navigation: StudioNavigation
    @State private var filter = TaskFilter.all

    var body: some View {
        let jobs = filter.jobs(session)
        Group {
            if session.snapshot == nil {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if jobs.isEmpty {
                ContentUnavailableView(filter == .all ? "还没有任务" : "没有\(filter.title)的任务",
                                       systemImage: "list.bullet.rectangle",
                                       description: Text("在“创作”中生成后，进度和结果会显示在这里。"))
            } else {
                ScrollView {
                    LazyVStack(spacing: 8) {
                        ForEach(jobs) { job in
                            JobRow(session: session, job: job) {
                                navigation.open(MediaRoute(item: .job(job.id), context: jobs.map { .job($0.id) }), in: .tasks)
                            }
                        }
                    }
                    .padding(16)
                    .frame(maxWidth: 820)
                    .frame(maxWidth: .infinity)
                }
                .refreshable { await session.refresh() }
            }
        }
        .navigationTitle("任务")
        .toolbar {
            ToolbarItem(placement: .principal) {
                Picker("筛选", selection: $filter) {
                    ForEach(TaskFilter.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
                .fixedSize()
                .accessibilityIdentifier("tasks.filter")
            }
        }
    }
}

/// One job: what it is, where it is, and what can be done with it.
struct JobRow: View {
    let session: StudioSession
    let job: Job
    let open: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button(action: open) {
            HStack(spacing: 12) {
                MediaThumbnail(media: session.media, key: job.status == .done ? job.result : nil,
                               variant: job.kind == .image ? .thumb : .poster, kind: job.kind)
                    .frame(width: 72, height: 54)
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                VStack(alignment: .leading, spacing: 4) {
                    Text(job.prompt.isEmpty ? "（无提示词）" : job.prompt)
                        .font(.subheadline)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                        .foregroundStyle(.primary)
                    HStack(spacing: 6) {
                        StatusBadge(job: job)
                        Text(session.snapshot?.label(for: job.model) ?? job.model)
                            .lineLimit(1)
                        Text(job.created, format: .relative(presentation: .named))
                    }
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.tertiary)
                    .accessibilityHidden(true)
            }
            .padding(10)
            .background(Palette.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.line)
            }
            .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(PressableStyle())
        .accessibilityLabel("\(job.prompt)，\(job.kind.title)，\(StatusBadge.text(job))")
        .accessibilityIdentifier("job.\(job.id)")
        .accessibilityActions {
            if session.snapshot?.canWithdraw(job) == true {
                Button("撤回排队") { Task { await session.withdraw(job) } }
            }
            if !job.status.isActive {
                Button("修改后重新生成") { session.edit(job) }
                Button("再次生成") { Task { await session.prepareRetry(job) } }
            }
            if job.status == .done {
                Button(session.isFavorite(.job(job.id)) ? "取消收藏" : "收藏") {
                    Task { await session.setFavorite(.job(job.id), !session.isFavorite(.job(job.id))) }
                }
            }
        }
        .contextMenu { JobActions(session: session, job: job) }
        .animation(Motion.enter(reduceMotion: reduceMotion), value: job.status)
    }
}

/// Cancel, retry, edit and delete, shared by rows and the detail view.
struct JobActions: View {
    let session: StudioSession
    let job: Job

    var body: some View {
        if session.snapshot?.canWithdraw(job) == true {
            Button("撤回排队（退回积分）", systemImage: "arrow.uturn.backward.circle") { Task { await session.withdraw(job) } }
        }
        if !job.status.isActive {
            Button("再次生成", systemImage: "arrow.clockwise") { Task { await session.prepareRetry(job) } }
            Button("修改后重新生成", systemImage: "pencil") { session.edit(job) }
            if job.kind == .image, job.status == .done {
                Button("图生视频", systemImage: "film") { session.imageToVideo(job) }
            }
        }
        if job.status == .done {
            Button(session.isFavorite(.job(job.id)) ? "取消收藏" : "收藏",
                   systemImage: session.isFavorite(.job(job.id)) ? "star.slash" : "star") {
                Task { await session.setFavorite(.job(job.id), !session.isFavorite(.job(job.id))) }
            }
        }
        if !job.status.isActive {
            Divider()
            Button("删除", systemImage: "trash", role: .destructive) { Task { await session.delete(job) } }
        }
    }
}

struct StatusBadge: View {
    let job: Job

    var body: some View {
        HStack(spacing: 4) {
            if job.status == .running {
                ProgressView().controlSize(.mini)
            } else {
                Circle().fill(color).frame(width: 7, height: 7)
            }
            Text(Self.text(job))
                .monospacedDigit()
        }
        .foregroundStyle(color)
        .accessibilityIdentifier("job.\(job.id).status")
    }

    static func text(_ job: Job) -> String {
        if job.status == .queued, let ahead = job.ahead, ahead > 0 { return "排队中 · 前面 \(ahead) 个" }
        if job.status == .running, let median = job.etaMedian, let elapsed = job.elapsed, median > elapsed {
            return "生成中 · 约 \(Int((median - elapsed).rounded(.up))) 秒"
        }
        return job.status.title
    }

    private var color: Color {
        switch job.status {
        case .done: .green
        case .failed: .red
        case .cancelled: .secondary
        case .queued, .uncertain: .orange
        case .running: Palette.accent
        }
    }
}

/// A quick press response for custom rows and cards.
struct PressableStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.985 : 1)
            .opacity(configuration.isPressed ? 0.85 : 1)
            .animation(Motion.feedback(reduceMotion: reduceMotion), value: configuration.isPressed)
    }
}
