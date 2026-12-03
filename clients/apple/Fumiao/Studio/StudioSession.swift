import Accessibility
import AVFoundation
import Foundation
import Observation

/// A generation the person still has to confirm, e.g. generating a job again on a route
/// that charges at most a quoted amount.
struct GenerationConfirmation: Identifiable, Equatable {
    let id = UUID()
    let job: Job
    let draft: Draft
    let quote: MediaQuote?
    let amount: Decimal?
    let available: Decimal
    let uid: UUID
    let workspace: Int
    /// The price list the confirmation shows; the job is refused if it changed since.
    let priceRevision: Int?

    var message: String {
        let charge = quote.map { "本次最高冻结 \($0.maxChargeText) 积分" }
            ?? amount.map { "本次使用 \(PriceState.format($0)) 积分" } ?? "本次生成尚未定价"
        return "\(charge)，当前空间可用 \(PriceState.format(available)) 积分。实际扣费以完成时为准，失败或取消会退回冻结的积分。"
    }

    var allowed: Bool {
        guard let charge = quote?.maxCharge ?? amount else { return false }
        return available >= charge
    }
}

enum FrameSlot {
    case first, last
}

/// Where an import was started. Photos and files can take a while to load (iCloud); an import
/// only lands in the workspace and draft it was started from.
struct ImportContext: Equatable {
    let user: Int
    let workspace: Int
    let draftKey: String
}

/// A reference file on its way to the server.
struct ReferenceUpload: Identifiable, Equatable {
    let id = UUID()
    let name: String
}

/// A request to show something, e.g. the job that just finished.
struct FocusRequest: Equatable {
    let id = UUID()
    let job: Int
}

/// One signed-in site: the studio state of the selected workspace, the draft, quotes,
/// submissions and media. Everything here belongs to one site, account and workspace;
/// switching any of them starts from that combination's own state.
@MainActor
@Observable
final class StudioSession {
    let site: Site
    let client: StudioClient
    let media: MediaLibrary

    private(set) var snapshot: StudioSnapshot?
    private(set) var loadError: StudioError?
    private(set) var isRefreshing = false
    private(set) var switchingWorkspace: Int?
    private(set) var draft = Draft()
    private(set) var quote: MediaQuote?
    private(set) var quoteError: String?
    private(set) var isSubmitting = false
    private(set) var submitError: String?
    private(set) var uploads: [ReferenceUpload] = []
    private(set) var notices: [Notice] = []
    private(set) var busyJobs: Set<Int> = []
    private(set) var focus: FocusRequest?
    /// The draft that a history version or image-to-video replaced, restorable in one step.
    private(set) var draftBackup: Draft?
    /// Set when a history version or an image is loaded into the composer, so the window
    /// shows the editor.
    private(set) var composeRequest: UUID?
    var confirmation: GenerationConfirmation?

    /// The server no longer accepts the session.
    @ObservationIgnored var onExpired: (() -> Void)?
    @ObservationIgnored private var draftKey: String?
    @ObservationIgnored private var pollTask: Task<Void, Never>?
    @ObservationIgnored private var quoteTask: Task<Void, Never>?
    @ObservationIgnored private var quoteKey: String?
    @ObservationIgnored private var refreshGeneration = 0
    @ObservationIgnored private var confirmationGeneration = 0

    init(site: Site, client: StudioClient) {
        self.site = site
        self.client = client
        media = MediaLibrary(client: client)
    }

    // MARK: - Lifecycle

    func start() {
        guard pollTask == nil else { return }
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                await self.refresh()
                let active = self.snapshot?.jobs.contains { $0.status.isActive } ?? false
                try? await Task.sleep(for: .seconds(active ? 3 : 20))
            }
        }
    }

    /// Stops polling while the app is in the background.
    func pause() {
        pollTask?.cancel()
        pollTask = nil
        saveDraftNow()
    }

    func signOut() async {
        stop()
        await client.signOut()
        media.discardExports()
    }

    private func stop() {
        pause()
        quoteTask?.cancel()
    }

    private func sessionExpired() {
        stop()
        client.forgetSession()
        media.discardExports()
        onExpired?()
    }

    // MARK: - State

    private var workspaceKey: String {
        "FumiaoWorkspace." + DataStoreID.make(for: site.origin).uuidString
    }

    /// The workspace this device last used on the site.
    private var preferredWorkspace: Int? {
        get { UserDefaults.standard.object(forKey: workspaceKey) as? Int }
        set { UserDefaults.standard.set(newValue, forKey: workspaceKey) }
    }

    func refresh() async {
        refreshGeneration += 1
        let generation = refreshGeneration
        let requested = switchingWorkspace ?? preferredWorkspace
        isRefreshing = true
        defer { if generation == refreshGeneration { isRefreshing = false } }
        do {
            let response = try await client.send("GET", "/api/state", workspace: requested)
            guard generation == refreshGeneration else { return }
            guard let next = StudioSnapshot(response.json) else {
                throw StudioError(kind: .unexpected, message: "工作台数据无法识别，请更新应用后重试")
            }
            if let requested, next.workspaceID != requested, switchingWorkspace != nil { return }
            apply(next)
            loadError = nil
        } catch let error as StudioError {
            guard generation == refreshGeneration else { return }
            if error.kind == .signedOut { return sessionExpired() }
            if requested != nil, [403, 404].contains(error.status ?? 0) {
                // The workspace is gone or no longer shared with this account.
                preferredWorkspace = nil
                switchingWorkspace = nil
                return await refresh()
            }
            loadError = error
        } catch {
            loadError = StudioError(kind: .unexpected, message: error.localizedDescription)
        }
    }

    private func apply(_ next: StudioSnapshot) {
        let previous = snapshot
        if let previous, previous.workspaceID != next.workspaceID || previous.me.id != next.me.id {
            // Notices and confirmations belong to the workspace they were raised in.
            notices = []
            confirmation = nil
            confirmationGeneration += 1
        }
        snapshot = next
        switchingWorkspace = nil
        if preferredWorkspace != next.workspaceID { preferredWorkspace = next.workspaceID }
        if previous?.workspaceID != next.workspaceID || previous?.me.id != next.me.id || draftKey == nil {
            restoreDraft(for: next)
        } else if previous?.pricing.revision != next.pricing.revision || previous?.credits != next.credits {
            scheduleQuote(immediately: true)
        }
        if let previous { announceTransitions(from: previous, to: next) }
        media.retryDue()
    }

    /// Wraps a notice action so it only runs in the workspace that raised it.
    private func bound(_ action: @escaping @MainActor (StudioSession) -> Void) -> @MainActor () -> Void {
        let workspace = snapshot?.workspaceID
        let user = snapshot?.me.id
        return { [weak self] in
            guard let self, self.snapshot?.workspaceID == workspace, self.snapshot?.me.id == user else { return }
            action(self)
        }
    }

    private func announceTransitions(from previous: StudioSnapshot, to next: StudioSnapshot) {
        for job in next.jobs {
            guard let old = previous.job(job.id), old.status.isActive, !job.status.isActive else { continue }
            switch job.status {
            case .done:
                if let result = job.result { media.forgetMissing(result) }
                post(Notice(style: .success, title: "\(job.kind.title)已生成", message: Self.excerpt(job.prompt),
                            actions: [Notice.Action(title: "查看", identifier: "show-job-\(job.id)",
                                                    perform: bound { $0.focus = FocusRequest(job: job.id) })], lifetime: 8))
            case .failed:
                post(Notice(style: .failure, title: "生成失败", message: job.note.nonEmpty ?? "冻结的积分已退回，可以修改后重试。",
                            actions: [Notice.Action(title: "查看", identifier: "show-job-\(job.id)",
                                                    perform: bound { $0.focus = FocusRequest(job: job.id) })], lifetime: 10))
            default:
                break
            }
        }
    }

    static func excerpt(_ text: String) -> String {
        let line = text.replacingOccurrences(of: "\n", with: " ")
        return line.count > 40 ? String(line.prefix(40)) + "…" : line
    }

    func selectWorkspace(_ id: Int) async {
        guard id != snapshot?.workspaceID, switchingWorkspace != id else { return }
        saveDraftNow()
        switchingWorkspace = id
        quoteTask?.cancel()
        quote = nil
        quoteKey = nil
        _ = try? await client.send("POST", "/api/workspaces/\(id)/select", workspace: id)
        await refresh()
    }

    func consumeFocus() {
        focus = nil
    }

    func showJob(_ id: Int) {
        focus = FocusRequest(job: id)
    }

    // MARK: - Draft

    private func restoreDraft(for state: StudioSnapshot) {
        saveDraftNow()
        let key = DraftArchive.key(site: site, user: state.me.id, workspace: state.workspaceID)
        draftKey = key
        var restored: Draft
        if var saved = DraftArchive.load(key) {
            saved.refs = saved.refs.filter(state.hasReference)
            if let first = saved.firstFrame, !state.hasReference(first) { saved.firstFrame = nil }
            if let last = saved.lastFrame, !state.hasReference(last) { saved.lastFrame = nil }
            if state.isAvailable(saved.model) {
                restored = DraftRules.normalize(state, saved)
            } else {
                restored = DraftRules.switching(state, saved, to: saved.kind)
            }
            restored.submitID = saved.submitID
        } else {
            restored = DraftRules.opening(state)
        }
        draft = restored
        draftBackup = DraftArchive.load(key + DraftArchive.backupSuffix)
        submitError = nil
        scheduleQuote(immediately: true)
    }

    /// Every edit goes through here: a changed draft is a new submission (new `uid`), and
    /// the draft is saved and re-quoted.
    func update(_ change: (inout Draft) -> Void) {
        var next = draft
        change(&next)
        guard next != draft else { return }
        if next.submitID == draft.submitID { next.submitID = UUID() }
        let requote = estimateKey(next) != estimateKey(draft)
        draft = next
        submitError = nil
        saveDraftNow()
        if requote { scheduleQuote() }
    }

    func setPrompt(_ prompt: String) {
        update { $0.prompt = prompt }
    }

    func setKind(_ kind: CreationKind) {
        guard let snapshot, kind != draft.kind else { return }
        let next = DraftRules.switching(snapshot, draft, to: kind)
        update { $0 = next }
    }

    func setModel(_ model: String) {
        guard let snapshot, model != draft.model else { return }
        update { draft in
            draft.choose(model)
            draft.params = nil
            draft = DraftRules.normalize(snapshot, draft)
        }
    }

    func setParameter(_ name: String, _ value: FormValue) {
        guard let snapshot else { return }
        let next = DraftRules.edit(snapshot, draft, field: name, to: value)
        update { $0 = next }
    }

    func removeReference(_ id: String) {
        update { $0.refs.removeAll { $0 == id } }
    }

    /// Opens a job in the composer to change it and generate again. The current draft is
    /// kept as a one-step backup.
    @discardableResult
    func edit(_ job: Job) -> Bool {
        guard let snapshot else { return false }
        var next = DraftRules.repeating(snapshot, job)
        next.refs = next.refs.filter(snapshot.hasReference)
        return replaceDraft(with: next, notice: "已载入 #\(job.id) 的设置")
    }

    /// Starts a video from an image result: as the first frame, or as a reference.
    @discardableResult
    func imageToVideo(_ job: Job) -> Bool {
        guard let snapshot, job.kind == .image, let image = job.result else { return false }
        var next = DraftRules.switching(snapshot, draft, to: .video)
        next.prompt = ""
        next.parent = nil
        next.refs = []
        next.firstFrame = nil
        next.lastFrame = nil
        if next.usesFrames {
            next.firstFrame = image
        } else {
            next.refs = [image]
        }
        return replaceDraft(with: next, notice: "已用这张图片开始新视频")
    }

    private func replaceDraft(with next: Draft, notice title: String) -> Bool {
        if !uploads.isEmpty || isSubmitting {
            post(Notice(style: .warning, title: isSubmitting ? "正在提交，请稍后再载入" : "参考素材上传中，请稍后再载入", lifetime: 4))
            return false
        }
        if let snapshot, DraftRules.isMeaningful(snapshot, draft) { storeBackup(draft) }
        update { $0 = next }
        composeRequest = UUID()
        post(Notice(style: .info, title: title, message: draftBackup == nil ? nil : "原来的草稿已暂存。",
                    actions: draftBackup == nil ? [] : [Notice.Action(title: "恢复刚才草稿", identifier: "draft.restore",
                                                                       perform: bound { $0.restoreBackup() })], lifetime: 8))
        return true
    }

    private func storeBackup(_ value: Draft?) {
        draftBackup = value
        guard let draftKey else { return }
        if let value {
            DraftArchive.save(value, key: draftKey + DraftArchive.backupSuffix)
        } else {
            DraftArchive.remove(draftKey + DraftArchive.backupSuffix)
        }
    }

    func restoreBackup() {
        guard let backup = draftBackup, let snapshot else { return }
        storeBackup(nil)
        var restored = DraftRules.normalize(snapshot, backup)
        restored.refs = restored.refs.filter(snapshot.hasReference)
        update { $0 = restored }
    }

    func discardBackup() {
        storeBackup(nil)
    }

    func setH3Mode(_ mode: String) {
        guard let snapshot else { return }
        update { draft in
            draft.h3Mode = mode
            draft = DraftRules.normalize(snapshot, draft)
        }
    }

    /// Puts an image into the first or last frame. Both frames must share an aspect ratio.
    func assignFrame(_ id: String, last: Bool) {
        guard let snapshot else { return }
        let other = last ? draft.firstFrame : draft.lastFrame
        if let other, DraftRules.framesDiffer(snapshot, other, id) {
            return post(Notice(style: .warning, title: "请使用比例相同的首尾帧图片", lifetime: 5))
        }
        update { draft in
            if last { draft.lastFrame = id } else { draft.firstFrame = id }
        }
    }

    func clearFrame(last: Bool) {
        update { draft in
            if last { draft.lastFrame = nil } else { draft.firstFrame = nil }
        }
    }

    func setFlowSource(_ job: Int?) {
        update { $0.flowSourceJob = job }
    }

    func saveDraftNow() {
        guard let draftKey else { return }
        DraftArchive.save(draft, key: draftKey)
    }

    // MARK: - Quotes

    private func estimateKey(_ draft: Draft) -> String? {
        guard let snapshot, snapshot.isAvailable(draft.model),
              draft.kind != .audio || !draft.prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else { return nil }
        return "\(snapshot.me.id)/\(snapshot.workspaceID)/\(snapshot.pricing.revision ?? 0)/"
            + DraftRules.estimateBody(snapshot, draft).encoded
    }

    private func scheduleQuote(immediately: Bool = false) {
        quoteTask?.cancel()
        guard let snapshot, let key = estimateKey(draft), snapshot.isPublished(draft.model) else {
            quote = nil
            quoteError = nil
            quoteKey = nil
            return
        }
        if key != quoteKey {
            quote = nil
            quoteError = nil
        }
        quoteKey = key
        let body = DraftRules.estimateBody(snapshot, draft)
        let workspace = snapshot.workspaceID
        quoteTask = Task { [weak self] in
            if !immediately { try? await Task.sleep(for: .milliseconds(250)) }
            guard !Task.isCancelled, let self else { return }
            do {
                let response = try await self.client.send("POST", "/api/estimate", workspace: workspace, json: body)
                guard !Task.isCancelled, self.quoteKey == key else { return }
                self.quote = MediaQuote(response.json)
                self.quoteError = self.quote == nil ? "未取得当前报价" : nil
            } catch {
                guard !Task.isCancelled, self.quoteKey == key else { return }
                if (error as? StudioError)?.kind == .signedOut { return self.sessionExpired() }
                self.quote = nil
                self.quoteError = (error as? StudioError)?.message ?? "无法取得当前报价"
            }
            // Prices can change; refresh the quote while the draft stays the same.
            try? await Task.sleep(for: .seconds(18))
            guard !Task.isCancelled, self.quoteKey == key else { return }
            self.scheduleQuote(immediately: true)
        }
    }

    var price: PriceState? {
        snapshot.map { DraftRules.price($0, draft, quote: quote) }
    }

    /// Why the generate button is off, or `nil` when it can generate.
    var blocker: String? {
        guard let snapshot else { return "正在载入工作台" }
        if switchingWorkspace != nil { return "正在切换工作区" }
        if !uploads.isEmpty { return "参考素材上传中" }
        return DraftRules.blocker(snapshot, draft, quote: quote, quoteError: quoteError)
    }

    // MARK: - Generation

    func submit() async {
        guard let snapshot, !isSubmitting, blocker == nil else { return }
        let sent = draft
        let key = draftKey
        let quote = snapshot.isPublished(sent.model) ? self.quote : nil
        isSubmitting = true
        submitError = nil
        defer { isSubmitting = false }
        do {
            let response = try await client.send("POST", sent.kind.submitPath, workspace: snapshot.workspaceID,
                                                  json: DraftRules.request(snapshot, sent, quote: quote))
            guard let id = response.json["id"]?.int, id > 0 else {
                throw StudioError(kind: .unexpected, message: "提交结果尚未确认，请重试")
            }
            var restored = false
            if key == draftKey, draft.submitID == sent.submitID {
                if let backup = draftBackup {
                    storeBackup(nil)
                    let normalized = DraftRules.normalize(snapshot, backup)
                    update { $0 = normalized }
                    restored = true
                } else {
                    update { draft in
                        draft.prompt = ""
                        draft.refs = []
                        draft.firstFrame = nil
                        draft.lastFrame = nil
                        draft.parent = nil
                        draft.flowSourceJob = nil
                        draft.submitID = UUID()
                    }
                }
            }
            post(Notice(style: .success, title: restored ? "已加入生成队列，原草稿已恢复" : "已加入生成队列",
                        message: "可以继续创作，完成后会提醒你。",
                        actions: [Notice.Action(title: "查看任务", identifier: "show-job-\(id)",
                                                perform: bound { $0.focus = FocusRequest(job: id) })], lifetime: 5))
            await refresh()
        } catch let error as StudioError {
            switch error.kind {
            case .signedOut:
                sessionExpired()
            case .conflict:
                submitError = "价格或模型刚刚更新，请核对新的报价后再生成。"
                await refresh()
                scheduleQuote(immediately: true)
            case .connection:
                submitError = "网络中断，提交结果尚未确认。再次点击生成不会重复创建任务。"
            default:
                submitError = error.message
            }
        } catch {
            submitError = error.localizedDescription
        }
    }

    /// Withdraws a job that is still waiting in the queue; its frozen credits are returned.
    /// Once generation has started it can no longer be withdrawn.
    func withdraw(_ job: Job) async {
        guard let snapshot, snapshot.canWithdraw(job), !busyJobs.contains(job.id) else { return }
        busyJobs.insert(job.id)
        defer { busyJobs.remove(job.id) }
        do {
            try await client.send("POST", "/api/jobs/\(job.id)/cancel", workspace: snapshot.workspaceID, json: [:])
            post(Notice(style: .info, title: "已撤回排队", message: "冻结的积分已退回。",
                        actions: [Notice.Action(title: "重新编辑", identifier: "edit-job-\(job.id)",
                                                perform: bound { session in
                                                    if let current = session.snapshot?.job(job.id) { session.edit(current) }
                                                })], lifetime: 6))
        } catch let error as StudioError where error.kind == .conflict {
            post(Notice(style: .info, title: "已开始生成，无法撤回", message: "完成后会提醒你；失败时冻结的积分会退回。", lifetime: 6))
        } catch {
            report(error, title: "没有撤回")
        }
        await refresh()
    }

    func delete(_ job: Job) async {
        guard let snapshot, !busyJobs.contains(job.id) else { return }
        busyJobs.insert(job.id)
        defer { busyJobs.remove(job.id) }
        do {
            try await client.send("DELETE", "/api/jobs/\(job.id)", workspace: snapshot.workspaceID)
            post(Notice(style: .info, title: "已删除", lifetime: 3))
        } catch {
            report(error, title: "无法删除")
        }
        await refresh()
    }

    /// Prepares generating `job` again. Routes that charge at most a quoted amount are
    /// quoted again first; the person then confirms the maximum against the balance.
    func prepareRetry(_ job: Job) async {
        guard let snapshot, !busyJobs.contains(job.id) else { return }
        confirmationGeneration += 1
        let generation = confirmationGeneration
        let draft = DraftRules.repeating(snapshot, job)
        let fingerprint = RetryLedger.fingerprint(DraftRules.request(snapshot, draft, quote: nil))
        let uid = RetryLedger.uid(site: site, user: snapshot.me.id, workspace: snapshot.workspaceID, job: job.id,
                                  fingerprint: fingerprint)
        busyJobs.insert(job.id)
        defer { busyJobs.remove(job.id) }
        var quote: MediaQuote?
        if snapshot.isPublished(job.model) {
            do {
                let response = try await client.send("POST", "/api/estimate", workspace: snapshot.workspaceID,
                                                      json: DraftRules.estimateBody(snapshot, draft))
                quote = MediaQuote(response.json)
            } catch {
                guard generation == confirmationGeneration else { return }
                return report(error, title: "未取得当前报价")
            }
            guard generation == confirmationGeneration, snapshot.workspaceID == self.snapshot?.workspaceID else { return }
            guard quote != nil else {
                return post(Notice(style: .failure, title: "未取得当前报价", message: "请稍后重试。", lifetime: 6))
            }
        }
        confirmation = GenerationConfirmation(
            job: job, draft: draft, quote: quote, amount: DraftRules.legacyPrice(snapshot, draft),
            available: snapshot.credits.available, uid: uid, workspace: snapshot.workspaceID,
            priceRevision: quote?.priceRevision ?? snapshot.pricing.revision)
    }

    func dismissConfirmation() {
        confirmationGeneration += 1
        confirmation = nil
    }

    func confirm(_ request: GenerationConfirmation) async {
        guard confirmation?.id == request.id, let snapshot, snapshot.workspaceID == request.workspace,
              !busyJobs.contains(request.job.id)
        else { return }
        confirmation = nil
        busyJobs.insert(request.job.id)
        defer { busyJobs.remove(request.job.id) }
        do {
            let response = try await client.send(
                "POST", request.draft.kind.submitPath, workspace: request.workspace,
                json: DraftRules.request(snapshot, request.draft, quote: request.quote, uid: request.uid,
                                         priceRevision: request.priceRevision))
            guard let id = response.json["id"]?.int, id > 0 else {
                throw StudioError(kind: .unexpected, message: "提交结果尚未确认，请重试")
            }
            RetryLedger.settle(site: site, user: snapshot.me.id, workspace: request.workspace, job: request.job.id)
            post(Notice(style: .success, title: "已重新加入生成队列",
                        actions: [Notice.Action(title: "查看任务", identifier: "show-job-\(id)",
                                                perform: bound { $0.focus = FocusRequest(job: id) })], lifetime: 5))
        } catch let error as StudioError where error.kind == .conflict {
            // Never resubmit on its own: the person confirms the new price.
            post(Notice(style: .warning, title: "价格已经更新", message: "没有按新价格生成，请重新点“再次生成”确认。", lifetime: 8))
        } catch {
            report(error, title: "没有重新生成")
        }
        await refresh()
    }

    // MARK: - Library

    /// The favorites API names jobs `job:<id>` and uploads `asset:<id>`; media file names are
    /// only for playback and export.
    static func libraryKey(_ item: MediaItem) -> String {
        switch item {
        case let .job(id): "job:\(id)"
        case let .asset(id): "asset:\(id)"
        }
    }

    func isFavorite(_ item: MediaItem) -> Bool {
        snapshot?.favorites.contains(Self.libraryKey(item)) ?? false
    }

    func setFavorite(_ item: MediaItem, _ favorite: Bool) async {
        guard let snapshot else { return }
        let key = Self.libraryKey(item)
        let workspace = snapshot.workspaceID
        if favorite { self.snapshot?.favorites.insert(key) } else { self.snapshot?.favorites.remove(key) }
        do {
            let response = try await client.send("PUT", "/api/favorites", workspace: workspace,
                                                  json: ["keys": JSON([key]), "favorite": .bool(favorite)])
            if self.snapshot?.workspaceID == workspace, let list = response.json["favorites"]?.array {
                self.snapshot?.favorites = Set(list.compactMap(\.string))
            }
        } catch {
            if self.snapshot?.workspaceID == workspace {
                if favorite { self.snapshot?.favorites.remove(key) } else { self.snapshot?.favorites.insert(key) }
            }
            report(error, title: favorite ? "没有收藏" : "没有取消收藏")
            return
        }
        post(Notice(style: .success, title: favorite ? "已收藏" : "已取消收藏",
                    actions: [Notice.Action(title: "撤销", identifier: "favorite.undo",
                                            perform: bound { session in Task { await session.setFavorite(item, !favorite) } })],
                    lifetime: 4))
    }

    // MARK: - References

    /// Uploads a reference picked from Photos, Files or a drop, then adds it to the draft.
    /// Captured when someone picks or drops files, before anything loads.
    func importContext() -> ImportContext? {
        guard let snapshot, let draftKey, switchingWorkspace == nil else { return nil }
        return ImportContext(user: snapshot.me.id, workspace: snapshot.workspaceID, draftKey: draftKey)
    }

    func upload(_ data: Data, filename: String, mime: String, frame: FrameSlot? = nil, context: ImportContext?) async {
        guard let context, context == importContext() else {
            return post(Notice(style: .info, title: "已切换工作区，没有导入 \(filename)", lifetime: 5))
        }
        guard let snapshot, draft.kind != .audio else {
            return post(Notice(style: .info, title: "语音生成不使用参考素材", lifetime: 4))
        }
        let kind = mime.hasPrefix("video/") ? "video" : mime.hasPrefix("audio/") ? "audio" : "image"
        if frame != nil || draft.usesFrames {
            guard kind == "image" else { return post(Notice(style: .warning, title: "首尾帧只接收图片", lifetime: 5)) }
        } else if let reason = referenceCapacityProblem(snapshot, kind: kind) {
            return post(Notice(style: .warning, title: reason, lifetime: 5))
        }
        if data.count > 16 * 1024 * 1024, kind == "image" {
            return post(Notice(style: .warning, title: "\(filename) 超过 16 MB", message: "请换一张更小的图片。", lifetime: 6))
        }
        let path = kind == "image" ? "/api/assets" : "/api/h3/references?kind=\(kind)"
        let upload = ReferenceUpload(name: filename)
        let key = draftKey
        uploads.append(upload)
        defer { uploads.removeAll { $0.id == upload.id } }
        do {
            let response = try await client.send(
                "POST", path, workspace: context.workspace, rawBody: data, contentType: mime,
                headers: ["X-File-Name": Self.encodeURIComponent(filename)], timeout: 300)
            guard let id = response.json["id"]?.string else {
                throw StudioError(kind: .unexpected, message: "服务器没有返回素材编号")
            }
            await refresh()
            guard key == draftKey, context == importContext() else { return }
            if let frame {
                assignFrame(id, last: frame == .last)
            } else if draft.usesFrames {
                assignFrame(id, last: draft.firstFrame != nil && draft.lastFrame == nil)
            } else {
                update { if !$0.refs.contains(id) { $0.refs.append(id) } }
            }
            if response.json["resized"]?.bool == true {
                post(Notice(style: .info, title: "图片较大，已按模型要求缩小", lifetime: 4))
            }
        } catch {
            report(error, title: "\(filename) 没有上传")
        }
    }

    private func referenceCapacityProblem(_ snapshot: StudioSnapshot, kind: String) -> String? {
        let model = draft.model
        if let flow = snapshot.flowSpec(model) {
            let maximum = flow.maxRefs ?? 0
            if kind != "image" { return "这个模型只接收图片参考" }
            return draft.refs.count >= maximum ? (maximum == 0 ? "这个模型不接收参考图片" : "最多选择 \(maximum) 张参考图片") : nil
        }
        guard let form = snapshot.forms[model] else { return "当前模型不支持参考素材" }
        if kind != "image", form.referenceModes.isEmpty { return "这个模型只接收图片参考" }
        let limit = form.references.max
        if limit <= 0 { return "当前模型不支持参考图片，请先切换支持参考图的模型" }
        if draft.refs.count + uploads.count >= limit { return "最多选择 \(limit) 个参考素材" }
        if kind == "image", let images = form.references.images {
            let pictures = draft.refs.filter { (snapshot.asset($0)?.mediaKind ?? .image) == .image }.count
            if pictures >= images { return "最多选择 \(images) 张参考图片，请先移除部分图片" }
        }
        return nil
    }

    var acceptsReferences: Bool {
        guard let snapshot, draft.kind != .audio else { return false }
        if let flow = snapshot.flowSpec(draft.model) { return (flow.maxRefs ?? 0) > 0 }
        return (snapshot.forms[draft.model]?.references.max ?? 0) > 0
    }

    static func encodeURIComponent(_ text: String) -> String {
        var allowed = CharacterSet.alphanumerics.intersection(CharacterSet(charactersIn: Unicode.Scalar(0)..<Unicode.Scalar(128)))
        allowed.insert(charactersIn: "-_.!~*'()")
        return text.addingPercentEncoding(withAllowedCharacters: allowed) ?? "upload"
    }

    // MARK: - Notices

    func post(_ notice: Notice) {
        notices.removeAll { $0.title == notice.title }
        notices.append(notice)
        if notices.count > 3 { notices.removeFirst(notices.count - 3) }
        AccessibilityNotification.Announcement(notice.message.map { "\(notice.title)，\($0)" } ?? notice.title).post()
        guard let lifetime = notice.lifetime else { return }
        let id = notice.id
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(lifetime))
            self?.dismissNotice(id)
        }
    }

    func dismissNotice(_ id: Notice.ID) {
        notices.removeAll { $0.id == id }
    }

    func report(_ error: Error, title: String) {
        if (error as? StudioError)?.kind == .signedOut { return sessionExpired() }
        let message = (error as? StudioError)?.message ?? error.localizedDescription
        post(Notice(style: .failure, title: title, message: message, lifetime: 8))
    }
}
