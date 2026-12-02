import Foundation
import Observation
import WebKit

#if os(macOS)
import AppKit
import CoreServices
#endif

/// One file the studio asked to download.
@MainActor
@Observable
final class DownloadItem: Identifiable {
    enum State: Equatable {
        case preparing
        case downloading
        case finished(URL)
        case failed(String)
        case cancelled
    }

    let id = UUID()
    let sourceURL: URL?
    let siteOrigin: WebOrigin?
    let startedAt = Date()
    fileprivate(set) var filename: String
    fileprivate(set) var state: State = .preparing
    /// `nil` while the size is unknown.
    fileprivate(set) var fractionCompleted: Double?
    fileprivate(set) var receivedBytes: Int64 = 0
    fileprivate(set) var expectedBytes: Int64?

    /// The window that started the download; banners appear there.
    @ObservationIgnored weak var browser: BrowserModel?
    @ObservationIgnored fileprivate var download: WKDownload?
    @ObservationIgnored fileprivate var originalRequest: URLRequest?
    @ObservationIgnored fileprivate var resumeData: Data?
    @ObservationIgnored fileprivate var stagingURL: URL?
    @ObservationIgnored fileprivate var progressObservation: NSKeyValueObservation?
    @ObservationIgnored fileprivate var interruptedByNetwork = false
    @ObservationIgnored fileprivate var automaticResumeUsed = false

    fileprivate init(download: WKDownload, browser: BrowserModel?) {
        self.download = download
        self.browser = browser
        originalRequest = download.originalRequest
        sourceURL = download.originalRequest?.url
        siteOrigin = browser?.site.origin
        filename = FileNames.sanitized(download.originalRequest?.url?.lastPathComponent ?? FileNames.fallbackName)
    }

    var isActive: Bool { state == .preparing || state == .downloading }

    var finishedURL: URL? {
        if case let .finished(url) = state { return url }
        return nil
    }

    var canRetry: Bool {
        guard case .failed = state, let browser, browser.site.origin == siteOrigin else { return false }
        if resumeData != nil { return true }
        guard let url = originalRequest?.url else { return false }
        return ConnectionPolicy.permitsTransfer(to: url)
    }

    var symbol: String { FileNames.symbol(for: filename) }

    var statusText: String {
        switch state {
        case .preparing:
            return "正在准备…"
        case .downloading:
            let received = ByteCountFormatter.string(fromByteCount: receivedBytes, countStyle: .file)
            if let expectedBytes, expectedBytes > 0 {
                let total = ByteCountFormatter.string(fromByteCount: expectedBytes, countStyle: .file)
                return "\(received) / \(total)"
            }
            return received
        case let .finished(url):
            #if os(macOS)
            let downloads = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
            return url.deletingLastPathComponent().standardizedFileURL == downloads?.standardizedFileURL
                ? "已存入“下载”文件夹" : "已保存"
            #else
            return "已下载"
            #endif
        case let .failed(reason):
            return reason
        case .cancelled:
            return "已取消"
        }
    }
}

/// Receives every WebKit download in the app, stages it privately, then moves the
/// finished file to Downloads (Mac) or the app's Downloads folder (iPhone and iPad,
/// visible in Files).
@MainActor
@Observable
final class DownloadCenter {
    private(set) var items: [DownloadItem] = []

    @ObservationIgnored private lazy var relay = Relay(center: self)

    var hasActiveDownloads: Bool { items.contains(where: \.isActive) }

    /// Called when a navigation became a download.
    func adopt(_ download: WKDownload, from browser: BrowserModel?) {
        let item = DownloadItem(download: download, browser: browser)
        attach(download, to: item)
        items.insert(item, at: 0)
        trimHistory()
        browser?.downloadDidStart(item)
    }

    func cancel(_ item: DownloadItem) {
        guard item.isActive else { return }
        item.state = .cancelled
        item.progressObservation = nil
        item.download?.cancel { _ in }
        item.download = nil
        discardStaging(for: item)
        trimHistory()
    }

    func retry(_ item: DownloadItem) {
        guard item.canRetry, let webView = item.browser?.webView else { return }
        item.state = .preparing
        item.fractionCompleted = nil
        if let resumeData = item.resumeData {
            item.resumeData = nil
            webView.resumeDownload(fromResumeData: resumeData) { [weak self] download in
                self?.attach(download, to: item)
            }
        } else if let request = item.originalRequest {
            discardStaging(for: item)
            webView.startDownload(using: request) { [weak self] download in
                self?.attach(download, to: item)
            }
        }
    }

    /// Picks up downloads that stopped because the network dropped, once per download.
    func resumeAfterReconnect() {
        for item in items where item.interruptedByNetwork && !item.automaticResumeUsed && item.canRetry {
            item.automaticResumeUsed = true
            retry(item)
        }
    }

    func clearInactive() {
        for item in items where !item.isActive { discardStaging(for: item) }
        items.removeAll { !$0.isActive }
    }

    func remove(_ item: DownloadItem) {
        guard !item.isActive else { return }
        discardStaging(for: item)
        items.removeAll { $0 === item }
    }

    private func trimHistory() {
        guard items.count > 50 else { return }
        for item in items.reversed() where !item.isActive {
            remove(item)
            if items.count <= 50 { break }
        }
    }

    // MARK: - WebKit callbacks

    private func attach(_ download: WKDownload, to item: DownloadItem) {
        guard item.isActive else {
            download.cancel { _ in }
            return
        }
        download.delegate = relay
        item.download = download
        item.interruptedByNetwork = false
        item.progressObservation = download.progress.observe(\.fractionCompleted, options: [.new]) { [weak item] progress, _ in
            let fraction = progress.totalUnitCount > 0 ? progress.fractionCompleted : nil
            let received = progress.completedUnitCount
            let expected = progress.totalUnitCount > 0 ? progress.totalUnitCount : nil
            Task { @MainActor in
                guard let item, item.isActive else { return }
                if let fraction, let current = item.fractionCompleted, abs(fraction - current) < 0.005, fraction < 1 {
                    return
                }
                item.state = .downloading
                item.fractionCompleted = fraction
                item.receivedBytes = received
                item.expectedBytes = expected
            }
        }
    }

    private func item(for download: WKDownload) -> DownloadItem? {
        items.first { $0.download === download }
    }

    fileprivate func decideDestination(for download: WKDownload, response: URLResponse, suggestedFilename: String) -> URL? {
        guard let item = item(for: download) else { return nil }
        let name = FileNames.sanitized(suggestedFilename, mimeType: response.mimeType)
        item.filename = name
        if response.expectedContentLength > 0 {
            item.expectedBytes = response.expectedContentLength
        }
        item.state = .downloading
        do {
            let directory = FileManager.default.temporaryDirectory
                .appendingPathComponent("FumiaoDownloads", isDirectory: true)
                .appendingPathComponent(UUID().uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let staging = directory.appendingPathComponent(name, isDirectory: false)
            item.stagingURL = staging
            return staging
        } catch {
            item.state = .failed("无法创建临时文件")
            return nil
        }
    }

    fileprivate func allowsRedirect(to request: URLRequest) -> Bool {
        guard let url = request.url else { return false }
        return ConnectionPolicy.permitsTransfer(to: url)
    }

    fileprivate func didFinish(_ download: WKDownload) {
        guard let item = item(for: download) else { return }
        item.progressObservation = nil
        item.download = nil
        guard let staged = item.stagingURL else {
            item.state = .failed("文件没有保存")
            return
        }
        do {
            let directory = try Self.destinationDirectory()
            let destination = FileNames.unique(in: directory, for: item.filename)
            try FileManager.default.moveItem(at: staged, to: destination)
            discardStaging(for: item)
            complete(item, at: destination)
        } catch {
            #if os(macOS)
            // Without the Downloads entitlement the sandbox refuses ~/Downloads; ask instead.
            saveWithPanel(item, staged: staged)
            #else
            item.state = .failed("无法保存文件")
            discardStaging(for: item)
            item.browser?.downloadDidFail(item)
            #endif
        }
    }

    fileprivate func didFail(_ download: WKDownload, error: Error, resumeData: Data?) {
        guard let item = item(for: download) else { return }
        item.progressObservation = nil
        item.download = nil
        if item.state == .cancelled { return }
        let failure = ConnectionFailure(error: error)
        item.resumeData = resumeData
        if resumeData == nil {
            discardStaging(for: item)
        }
        item.interruptedByNetwork = [.offline, .unreachable, .timedOut].contains(failure)
        item.state = .failed(Self.reason(for: failure))
        item.browser?.downloadDidFail(item)
        trimHistory()
    }

    private func complete(_ item: DownloadItem, at destination: URL) {
        #if os(macOS)
        markQuarantined(destination, source: item.sourceURL)
        DistributedNotificationCenter.default().post(
            name: Notification.Name("com.apple.DownloadFileFinished"),
            object: destination.path
        )
        #endif
        item.state = .finished(destination)
        item.fractionCompleted = 1
        item.browser?.downloadDidFinish(item)
        trimHistory()
    }

    private func discardStaging(for item: DownloadItem) {
        guard let staging = item.stagingURL else { return }
        item.stagingURL = nil
        try? FileManager.default.removeItem(at: staging.deletingLastPathComponent())
    }

    private static func reason(for failure: ConnectionFailure) -> String {
        switch failure {
        case .offline: "网络已断开，恢复后可继续"
        case .timedOut: "连接超时"
        case .unreachable: "无法连接到服务器"
        case .insecure, .blocked: "安全连接失败"
        case .crashed: "下载中断"
        case let .other(_, description): description
        }
    }

    static func destinationDirectory() throws -> URL {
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

    #if os(macOS)
    private func markQuarantined(_ url: URL, source: URL?) {
        var properties: [String: Any] = [
            kLSQuarantineAgentNameKey as String: "弗淼",
            kLSQuarantineTypeKey as String: kLSQuarantineTypeWebDownload as String,
        ]
        if let source, let origin = WebOrigin(source), ConnectionPolicy.permits(origin) {
            properties[kLSQuarantineDataURLKey as String] = origin.serialized
        }
        var values = URLResourceValues()
        values.quarantineProperties = properties
        var target = url
        try? target.setResourceValues(values)
    }

    private func saveWithPanel(_ item: DownloadItem, staged: URL) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = item.filename
        panel.canCreateDirectories = true
        panel.message = "选择保存“\(item.filename)”的位置"
        let finish: (NSApplication.ModalResponse) -> Void = { [weak self] response in
            guard let self, item.isActive else { return }
            guard response == .OK, let destination = panel.url else {
                item.state = .cancelled
                self.discardStaging(for: item)
                return
            }
            do {
                if FileManager.default.fileExists(atPath: destination.path) {
                    _ = try FileManager.default.replaceItemAt(destination, withItemAt: staged)
                } else {
                    try FileManager.default.moveItem(at: staged, to: destination)
                }
                self.discardStaging(for: item)
                self.complete(item, at: destination)
            } catch {
                item.state = .failed("无法保存文件")
                self.discardStaging(for: item)
                item.browser?.downloadDidFail(item)
            }
        }
        if let window = NSApp.keyWindow ?? NSApp.mainWindow {
            panel.beginSheetModal(for: window, completionHandler: finish)
        } else {
            finish(panel.runModal())
        }
    }
    #endif

    /// WebKit holds its download delegate weakly; this object lives as long as the center.
    private final class Relay: NSObject, WKDownloadDelegate {
        weak var center: DownloadCenter?

        init(center: DownloadCenter) {
            self.center = center
        }

        func download(
            _ download: WKDownload,
            decideDestinationUsing response: URLResponse,
            suggestedFilename: String,
            completionHandler: @escaping (URL?) -> Void
        ) {
            completionHandler(center?.decideDestination(for: download, response: response, suggestedFilename: suggestedFilename))
        }

        func download(
            _ download: WKDownload,
            willPerformHTTPRedirection response: HTTPURLResponse,
            newRequest request: URLRequest,
            decisionHandler: @escaping (WKDownload.RedirectPolicy) -> Void
        ) {
            decisionHandler(center?.allowsRedirect(to: request) == true ? .allow : .cancel)
        }

        func downloadDidFinish(_ download: WKDownload) {
            center?.didFinish(download)
        }

        func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
            center?.didFail(download, error: error, resumeData: resumeData)
        }
    }
}
