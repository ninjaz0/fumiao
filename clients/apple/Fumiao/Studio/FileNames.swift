import Foundation
import UniformTypeIdentifiers

/// Turns a server- or page-supplied file name into a safe local one.
///
/// Names come from `download` attributes, `Content-Disposition` headers and asset
/// metadata, so they are untrusted: path separators, control characters and bidi
/// overrides (which can disguise an extension) are removed, hidden-file prefixes are
/// dropped and length is bounded.
enum FileNames {
    static let fallbackName = "下载"
    private static let maximumBytes = 200

    private static let bidiControls: Set<Unicode.Scalar> = [
        "\u{061C}", "\u{200E}", "\u{200F}", "\u{202A}", "\u{202B}", "\u{202C}", "\u{202D}", "\u{202E}",
        "\u{2066}", "\u{2067}", "\u{2068}", "\u{2069}",
    ]

    static func sanitized(_ raw: String, mimeType: String? = nil) -> String {
        var scalars = String.UnicodeScalarView()
        for scalar in raw.unicodeScalars {
            if bidiControls.contains(scalar) || CharacterSet.controlCharacters.contains(scalar) { continue }
            switch scalar {
            case "/", "\\", ":": scalars.append("-")
            default: scalars.append(scalar)
            }
        }
        var name = String(scalars).trimmingCharacters(in: .whitespacesAndNewlines)
        while name.hasPrefix(".") || name.hasPrefix("-") {
            name.removeFirst()
        }
        while name.hasSuffix(".") || name.hasSuffix(" ") {
            name.removeLast()
        }
        if name.isEmpty { name = fallbackName }

        var base = (name as NSString).deletingPathExtension
        var ext = (name as NSString).pathExtension
        if base.isEmpty { base = fallbackName }
        if ext.isEmpty, let mimeType, let type = UTType(mimeType: mimeType), let preferred = type.preferredFilenameExtension {
            ext = preferred
        }
        if ext.utf8.count > 16 || ext.contains(" ") {
            base = name
            ext = ""
        }
        let suffix = ext.isEmpty ? "" : "." + ext
        while base.utf8.count + suffix.utf8.count > maximumBytes, !base.isEmpty {
            base.removeLast()
        }
        if base.isEmpty { base = fallbackName }
        return base + suffix
    }

    /// `name`, or `name 2`, `name 3`… so nothing existing is overwritten.
    static func unique(in directory: URL, for name: String) -> URL {
        let fileManager = FileManager.default
        var candidate = directory.appendingPathComponent(name, isDirectory: false)
        guard fileManager.fileExists(atPath: candidate.path) else { return candidate }
        let base = (name as NSString).deletingPathExtension
        let ext = (name as NSString).pathExtension
        for index in 2...9_999 {
            let next = ext.isEmpty ? "\(base) \(index)" : "\(base) \(index).\(ext)"
            candidate = directory.appendingPathComponent(next, isDirectory: false)
            if !fileManager.fileExists(atPath: candidate.path) { return candidate }
        }
        return directory.appendingPathComponent("\(UUID().uuidString)-\(name)", isDirectory: false)
    }

    static func symbol(for name: String) -> String {
        guard let type = UTType(filenameExtension: (name as NSString).pathExtension) else { return "doc" }
        if type.conforms(to: .movie) || type.conforms(to: .video) { return "film" }
        if type.conforms(to: .image) { return "photo" }
        if type.conforms(to: .audio) { return "waveform" }
        if type.conforms(to: .archive) { return "doc.zipper" }
        if type.conforms(to: .pdf) { return "doc.richtext" }
        if type.conforms(to: .text) { return "doc.text" }
        return "doc"
    }
}
