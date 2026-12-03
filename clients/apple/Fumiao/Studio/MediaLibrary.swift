import AVFoundation
import Foundation
import ImageIO

#if os(macOS)
import AppKit
typealias PlatformImage = NSImage
#else
import UIKit
typealias PlatformImage = UIImage
#endif

/// Private media of one signed-in site: thumbnails in memory, players that send the
/// session only to the site, and exported files for sharing and saving.
///
/// Everything is per session, so signing out or switching sites leaves nothing behind for
/// the next account.
@MainActor
@Observable
final class MediaLibrary {
    enum Variant: String {
        case original
        case thumb
        case poster
    }

    /// Bumped when failed thumbnails may be fetched again; views use it as a task identity.
    private(set) var revision = 0

    @ObservationIgnored private let client: StudioClient
    @ObservationIgnored private let loader: PrivateMediaLoader
    @ObservationIgnored private let images = NSCache<NSString, PlatformImage>()
    /// Failed fetches wait before the next try: 15 s, doubling to at most 5 minutes. Posters
    /// that are still being prepared answer 404 for a while.
    @ObservationIgnored private var failures: [String: (attempts: Int, until: Date)] = [:]
    @ObservationIgnored private var loading: [String: Task<PlatformImage?, Never>] = [:]
    @ObservationIgnored private var exports: [String: URL] = [:]

    init(client: StudioClient) {
        self.client = client
        loader = PrivateMediaLoader(client: client)
        images.countLimit = 400
        images.totalCostLimit = 96 * 1024 * 1024
    }

    nonisolated static func path(_ key: String, variant: Variant = .original, download: Bool = false) -> String {
        var path = "/media/" + key
        if download { return path + "?download=true" }
        if variant != .original { path += "?variant=" + variant.rawValue }
        return path
    }

    func cachedImage(_ key: String, variant: Variant) -> PlatformImage? {
        images.object(forKey: "\(variant.rawValue):\(key)" as NSString)
    }

    /// A downscaled image for grids and lists. Posters that are not ready yet return `nil`.
    func image(_ key: String, variant: Variant, maxPixel: CGFloat = 640) async -> PlatformImage? {
        let cacheKey = "\(variant.rawValue):\(key)"
        if let image = images.object(forKey: cacheKey as NSString) { return image }
        if let failure = failures[cacheKey], failure.until > Date() { return nil }
        if let task = loading[cacheKey] { return await task.value }
        let client = client
        let task = Task<PlatformImage?, Never> {
            guard let (data, _) = try? await client.data(Self.path(key, variant: variant), workspace: nil) else { return nil }
            return await Task.detached(priority: .utility) { Self.decode(data, maxPixel: maxPixel) }.value
        }
        loading[cacheKey] = task
        let image = await task.value
        loading[cacheKey] = nil
        if let image {
            failures[cacheKey] = nil
            images.setObject(image, forKey: cacheKey as NSString, cost: Int(image.size.width * image.size.height * 4))
        } else {
            let attempts = (failures[cacheKey]?.attempts ?? 0) + 1
            let delay = min(15 * pow(2, Double(attempts - 1)), 300)
            failures[cacheKey] = (attempts, Date().addingTimeInterval(delay))
        }
        return image
    }

    /// Lets a poster that was still being prepared be fetched again now.
    func forgetMissing(_ key: String) {
        let before = failures.count
        failures = failures.filter { !$0.key.hasSuffix(":" + key) }
        if failures.count != before { revision += 1 }
    }

    /// Called after the studio state refreshes (also after reconnecting): failed thumbnails
    /// whose wait is over are tried again, without a busy loop.
    func retryDue() {
        let now = Date()
        if failures.values.contains(where: { $0.until <= now }) { revision += 1 }
    }

    nonisolated static func decode(_ data: Data, maxPixel: CGFloat) -> PlatformImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixel,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        #if os(macOS)
        return NSImage(cgImage: image, size: NSSize(width: image.width, height: image.height))
        #else
        return UIImage(cgImage: image)
        #endif
    }

    /// A player item for private audio or video, loaded range by range through
    /// `PrivateMediaLoader` so the session never leaves the site's exact origin.
    func playerItem(_ key: String) -> AVPlayerItem? {
        guard let url = PrivateMediaLoader.url(for: key) else { return nil }
        let asset = AVURLAsset(url: url)
        asset.resourceLoader.setDelegate(loader, queue: loader.queue)
        return AVPlayerItem(asset: asset)
    }

    /// The original file, saved under the name the server gives it, for sharing or saving.
    func export(_ key: String) async throws -> URL {
        if let url = exports[key], FileManager.default.fileExists(atPath: url.path) { return url }
        let (file, response) = try await client.download(Self.path(key, download: true), workspace: nil)
        let name = FileNames.sanitized(Self.filename(response) ?? key, mimeType: response.mimeType)
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("FumiaoExports", isDirectory: true)
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let destination = directory.appendingPathComponent(name, isDirectory: false)
        try FileManager.default.moveItem(at: file, to: destination)
        exports[key] = destination
        return destination
    }

    /// Removes exported copies, cached images and pending media loads, e.g. on sign-out.
    func discardExports() {
        for url in exports.values { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        exports = [:]
        images.removeAllObjects()
        failures = [:]
        for task in loading.values { task.cancel() }
        loading = [:]
        loader.invalidate()
    }

    static func filename(_ response: HTTPURLResponse) -> String? {
        guard let disposition = response.value(forHTTPHeaderField: "Content-Disposition") else { return nil }
        for part in disposition.split(separator: ";").map({ $0.trimmingCharacters(in: .whitespaces) }) {
            if part.lowercased().hasPrefix("filename*="), let range = part.range(of: "''") {
                if let decoded = String(part[range.upperBound...]).removingPercentEncoding, !decoded.isEmpty { return decoded }
            }
        }
        for part in disposition.split(separator: ";").map({ $0.trimmingCharacters(in: .whitespaces) }) {
            if part.lowercased().hasPrefix("filename=") {
                let value = part.dropFirst("filename=".count).trimmingCharacters(in: CharacterSet(charactersIn: "\""))
                if !value.isEmpty { return value }
            }
        }
        return nil
    }
}
