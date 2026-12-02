import SwiftUI

/// A hairline page-load indicator. It appears only for loads that take longer than a
/// moment, so quick navigations inside the studio stay visually quiet.
struct LoadingBar: View {
    let isLoading: Bool
    let progress: Double

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var visible = false
    @State private var showTask: Task<Void, Never>?

    var body: some View {
        GeometryReader { proxy in
            Capsule()
                .fill(Palette.accent)
                .frame(width: max(proxy.size.width * displayedProgress, 0), height: 2)
                .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: displayedProgress)
        }
        .frame(height: 2)
        .opacity(visible ? 1 : 0)
        .animation(Motion.exit(reduceMotion: reduceMotion), value: visible)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .onChange(of: isLoading, initial: true) { _, loading in
            showTask?.cancel()
            if loading {
                showTask = Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(180))
                    guard !Task.isCancelled else { return }
                    visible = true
                }
            } else {
                visible = false
            }
        }
    }

    private var displayedProgress: Double {
        // WebKit reports ~0.1 as soon as a request starts; keep a sliver visible.
        min(max(progress, 0.08), 1)
    }
}
