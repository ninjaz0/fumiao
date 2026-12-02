import SwiftUI

/// One motion vocabulary for every native surface, matching the web tokens in
/// `apps/web/app/motion.css` (`--motion-feedback`, `--motion-enter`,
/// `--motion-exit`, `--motion-ease`).
///
/// SwiftUI animations retarget from the current presentation value, so a
/// banner or overlay can be dismissed mid-flight without jumping. With Reduce
/// Motion, movement is replaced by a short dissolve.
enum Motion {
    static let feedbackDuration = 0.12
    static let enterDuration = 0.18
    static let exitDuration = 0.11
    /// Small travel, like the web reveal (4–6 px).
    static let revealOffset: CGFloat = 6

    private static func curve(_ duration: Double) -> Animation {
        .timingCurve(0.2, 0.75, 0.25, 1, duration: duration)
    }

    static func enter(reduceMotion: Bool) -> Animation {
        reduceMotion ? .easeOut(duration: 0.1) : curve(enterDuration)
    }

    static func exit(reduceMotion: Bool) -> Animation {
        reduceMotion ? .easeOut(duration: 0.1) : curve(exitDuration)
    }

    static func feedback(reduceMotion: Bool) -> Animation {
        reduceMotion ? .easeOut(duration: 0.08) : curve(feedbackDuration)
    }

    /// Banners and floating chips: fade with a few points of travel.
    static func reveal(from edge: VerticalEdge = .top, reduceMotion: Bool) -> AnyTransition {
        guard !reduceMotion else { return .opacity }
        let distance = edge == .top ? -revealOffset : revealOffset
        return .asymmetric(
            insertion: .opacity.combined(with: .offset(y: distance)),
            removal: .opacity
        )
    }
}
