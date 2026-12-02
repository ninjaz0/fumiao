import SwiftUI

/// The Fumiao mark from `apps/web/public/mark.svg` (48 × 48 view box), drawn natively
/// so status screens do not depend on the network.
struct BrandMark: View {
    var size: CGFloat = 40

    var body: some View {
        Canvas { context, canvasSize in
            let scale = min(canvasSize.width, canvasSize.height) / 48
            for stroke in Self.strokes {
                var path = Path()
                path.addLines(stroke.points.map { CGPoint(x: $0.x * scale, y: $0.y * scale) })
                path.closeSubpath()
                context.fill(path, with: .color(stroke.color))
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    private struct Stroke {
        let points: [CGPoint]
        let color: Color
    }

    private static let strokes: [Stroke] = [
        Stroke(points: [CGPoint(x: 7, y: 33), CGPoint(x: 18, y: 7), CGPoint(x: 26, y: 7), CGPoint(x: 15, y: 33)],
               color: Color(rgb: 0xA9EEE4)),
        Stroke(points: [CGPoint(x: 18, y: 39), CGPoint(x: 30, y: 10), CGPoint(x: 38, y: 10), CGPoint(x: 26, y: 39)],
               color: Color(rgb: 0x6DB6FB)),
        Stroke(points: [CGPoint(x: 31, y: 36), CGPoint(x: 37, y: 21), CGPoint(x: 44, y: 21), CGPoint(x: 38, y: 36)],
               color: Color(rgb: 0xB7A9FC)),
    ]
}
