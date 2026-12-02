import SwiftUI

#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// Colors shared with the web studio, so native surfaces sit flush with the page.
///
/// Values mirror `packages/web-compat/src/status-page.ts` and the studio theme
/// colors written by `apps/web/home/bootstrap.ts`.
enum Palette {
    /// The studio accent (`--blue`).
    static let accent = Color(light: 0x3686AD, dark: 0x68A8DB)

    /// Background behind the web view before the first paint and between pages.
    static func pageBackground(dark: Bool) -> Color {
        Color(rgb: dark ? 0x171918 : 0xF8F9FA)
    }

    /// Card surface used by native status screens (`--surface`).
    static let surface = Color(light: 0xFFFFFF, dark: 0x1E1E1E)

    /// Hairline border used by native status screens (`--line`).
    static let line = Color(light: 0xE4E4E7, dark: 0x343438)

    #if os(macOS)
    static func platformPageBackground(dark: Bool) -> NSColor {
        NSColor(rgb: dark ? 0x171918 : 0xF8F9FA)
    }
    #else
    static func platformPageBackground(dark: Bool) -> UIColor {
        UIColor(rgb: dark ? 0x171918 : 0xF8F9FA)
    }
    #endif
}

extension Color {
    init(rgb: UInt32, opacity: Double = 1) {
        self.init(
            .sRGB,
            red: Double((rgb >> 16) & 0xFF) / 255,
            green: Double((rgb >> 8) & 0xFF) / 255,
            blue: Double(rgb & 0xFF) / 255,
            opacity: opacity
        )
    }

    /// A color that follows the effective light or dark appearance.
    init(light: UInt32, dark: UInt32) {
        #if os(macOS)
        self.init(nsColor: NSColor(name: nil) { appearance in
            let isDark = appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            return NSColor(rgb: isDark ? dark : light)
        })
        #else
        self.init(uiColor: UIColor { traits in
            UIColor(rgb: traits.userInterfaceStyle == .dark ? dark : light)
        })
        #endif
    }
}

#if os(macOS)
extension NSColor {
    convenience init(rgb: UInt32) {
        self.init(
            srgbRed: CGFloat((rgb >> 16) & 0xFF) / 255,
            green: CGFloat((rgb >> 8) & 0xFF) / 255,
            blue: CGFloat(rgb & 0xFF) / 255,
            alpha: 1
        )
    }
}
#else
extension UIColor {
    convenience init(rgb: UInt32) {
        self.init(
            red: CGFloat((rgb >> 16) & 0xFF) / 255,
            green: CGFloat((rgb >> 8) & 0xFF) / 255,
            blue: CGFloat(rgb & 0xFF) / 255,
            alpha: 1
        )
    }
}
#endif
