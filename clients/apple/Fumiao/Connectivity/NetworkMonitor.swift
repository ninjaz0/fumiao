import Foundation
import Network
import Observation

/// System network reachability, used to pause automatic retries while offline and to
/// reconnect as soon as a path returns.
@MainActor
@Observable
final class NetworkMonitor {
    private(set) var isOnline = true
    /// Low Data Mode or an expensive path such as a personal hotspot.
    private(set) var isConstrained = false

    @ObservationIgnored private let monitor = NWPathMonitor()

    init() {
        monitor.pathUpdateHandler = { [weak self] path in
            let online = path.status == .satisfied
            let constrained = path.isConstrained || path.isExpensive
            Task { @MainActor in
                self?.update(online: online, constrained: constrained)
            }
        }
        monitor.start(queue: DispatchQueue(label: "com.nvmes.fumiao.network", qos: .utility))
    }

    deinit {
        monitor.cancel()
    }

    private func update(online: Bool, constrained: Bool) {
        if isOnline != online { isOnline = online }
        if isConstrained != constrained { isConstrained = constrained }
    }
}
