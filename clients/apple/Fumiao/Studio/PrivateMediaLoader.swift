import AVFoundation
import Foundation
import UniformTypeIdentifiers

/// Feeds AVFoundation private media through the app's own requests.
///
/// AVFoundation's cookie option matches cookies by domain only, so another port on the same
/// host could receive the session. Here the player asks for `fumiao-media://` URLs and the
/// loader fetches the byte ranges it needs from the site: the cookie goes to the site's exact
/// origin only, signed redirects are followed without it, and nothing is cached.
final class PrivateMediaLoader: NSObject, AVAssetResourceLoaderDelegate, URLSessionDataDelegate, @unchecked Sendable {
    static let scheme = "fumiao-media"

    let queue = DispatchQueue(label: "com.nvmes.fumiao.media-loader")
    private let client: StudioClient
    private lazy var session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.httpAdditionalHeaders = ["User-Agent": StudioClient.userAgent]
        let operations = OperationQueue()
        operations.maxConcurrentOperationCount = 1
        operations.underlyingQueue = queue
        return URLSession(configuration: configuration, delegate: self, delegateQueue: operations)
    }()

    private struct Load {
        let request: AVAssetResourceLoadingRequest
        /// Bytes to drop when the server ignored the Range header.
        var skip: Int64 = 0
    }

    // Accessed on `queue` only.
    private var loads: [Int: Load] = [:]

    init(client: StudioClient) {
        self.client = client
    }

    static func url(for key: String) -> URL? {
        var components = URLComponents()
        components.scheme = scheme
        components.host = "media"
        components.path = "/" + key
        return components.url
    }

    func invalidate() {
        queue.async { [self] in
            for load in loads.values { load.request.finishLoading(with: CancellationError()) }
            loads = [:]
            session.invalidateAndCancel()
        }
    }

    // MARK: - AVAssetResourceLoaderDelegate

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                        shouldWaitForLoadingOfRequestedResource loadingRequest: AVAssetResourceLoadingRequest) -> Bool {
        guard let url = loadingRequest.request.url, url.scheme == Self.scheme,
              let key = url.pathComponents.last, key.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "." || $0 == "-" || $0 == "_" }),
              var request = client.authorizedRequest(MediaLibrary.path(key), timeout: 60)
        else { return false }
        var offset: Int64 = 0
        if let data = loadingRequest.dataRequest {
            offset = data.requestedOffset
            if data.requestsAllDataToEndOfResource {
                request.setValue("bytes=\(offset)-", forHTTPHeaderField: "Range")
            } else {
                let end = offset + Int64(max(data.requestedLength, 1)) - 1
                request.setValue("bytes=\(offset)-\(end)", forHTTPHeaderField: "Range")
            }
        }
        let task = session.dataTask(with: request)
        loads[task.taskIdentifier] = Load(request: loadingRequest, skip: 0)
        pendingOffsets[task.taskIdentifier] = offset
        task.resume()
        return true
    }

    // Requested start offsets, to detect servers that answer a range with the whole file.
    private var pendingOffsets: [Int: Int64] = [:]

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader, didCancel loadingRequest: AVAssetResourceLoadingRequest) {
        session.getAllTasks { [self] tasks in
            queue.async {
                for task in tasks where self.loads[task.taskIdentifier]?.request === loadingRequest {
                    task.cancel()
                    self.loads[task.taskIdentifier] = nil
                    self.pendingOffsets[task.taskIdentifier] = nil
                }
            }
        }
    }

    // MARK: - URLSessionDataDelegate

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(ForeignRedirects.redirect(request, origin: client.origin))
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard var load = loads[dataTask.taskIdentifier], let http = response as? HTTPURLResponse else {
            return completionHandler(.cancel)
        }
        guard (200..<300).contains(http.statusCode) else {
            load.request.finishLoading(with: StudioClient.error(status: http.statusCode, json: .null))
            loads[dataTask.taskIdentifier] = nil
            return completionHandler(.cancel)
        }
        let requested = pendingOffsets[dataTask.taskIdentifier] ?? 0
        var total = http.expectedContentLength
        if http.statusCode == 206, let range = http.value(forHTTPHeaderField: "Content-Range"),
           let slash = range.lastIndex(of: "/"), let length = Int64(range[range.index(after: slash)...]) {
            total = length
        } else if http.statusCode == 200 {
            load.skip = requested
        }
        if let information = load.request.contentInformationRequest {
            let mime = (http.mimeType ?? "video/mp4").lowercased()
            information.contentType = UTType(mimeType: mime)?.identifier ?? UTType.mpeg4Movie.identifier
            if total > 0 { information.contentLength = total }
            information.isByteRangeAccessSupported = http.statusCode == 206
                || http.value(forHTTPHeaderField: "Accept-Ranges")?.lowercased() == "bytes"
        }
        loads[dataTask.taskIdentifier] = load
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard var load = loads[dataTask.taskIdentifier] else { return }
        var chunk = data
        if load.skip > 0 {
            let dropped = min(Int64(chunk.count), load.skip)
            chunk = chunk.dropFirst(Int(dropped))
            load.skip -= dropped
            loads[dataTask.taskIdentifier] = load
        }
        if !chunk.isEmpty { load.request.dataRequest?.respond(with: chunk) }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let load = loads.removeValue(forKey: task.taskIdentifier) else { return }
        pendingOffsets[task.taskIdentifier] = nil
        if let error {
            if (error as NSError).code != NSURLErrorCancelled { load.request.finishLoading(with: error) }
        } else {
            load.request.finishLoading()
        }
    }
}
