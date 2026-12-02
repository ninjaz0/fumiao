import SwiftUI

/// A short, dismissible message shown above the page. Notices never block the studio:
/// they float at the top, can be swiped or closed away, and expire on their own.
struct Notice: Identifiable, Equatable {
    enum Style {
        case info, success, warning, failure

        var symbol: String {
            switch self {
            case .info: "info.circle.fill"
            case .success: "checkmark.circle.fill"
            case .warning: "exclamationmark.triangle.fill"
            case .failure: "xmark.octagon.fill"
            }
        }

        var tint: Color {
            switch self {
            case .info: Palette.accent
            case .success: .green
            case .warning: .orange
            case .failure: .red
            }
        }
    }

    struct Action: Identifiable {
        let id = UUID()
        let title: String
        var identifier: String?
        let perform: @MainActor () -> Void
    }

    let id = UUID()
    var style: Style
    var title: String
    var message: String?
    var actions: [Action] = []
    /// Seconds before the notice dismisses itself; `nil` keeps it until dismissed.
    var lifetime: Double? = 5

    static func == (lhs: Notice, rhs: Notice) -> Bool { lhs.id == rhs.id }
}

/// Shared surface for every floating banner, so they read as one family.
struct BannerSurface<Content: View>: View {
    @ViewBuilder var content: Content
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        content
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .frame(maxWidth: 560, alignment: .leading)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(contrast == .increased ? Color.primary.opacity(0.5) : Palette.line, lineWidth: 1)
            }
            .shadow(color: .black.opacity(0.08), radius: 14, y: 4)
    }
}

struct NoticeBanner: View {
    let notice: Notice
    let dismiss: () -> Void

    var body: some View {
        BannerSurface {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 12) {
                    summary
                    Spacer(minLength: 4)
                    actions
                    closeButton
                }
                VStack(alignment: .leading, spacing: 8) {
                    HStack(alignment: .top, spacing: 12) {
                        summary
                        Spacer(minLength: 4)
                        closeButton
                    }
                    if !notice.actions.isEmpty {
                        HStack(spacing: 16) { actions }
                            .padding(.leading, 30)
                    }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .gesture(DragGesture(minimumDistance: 12).onEnded { value in
            if value.translation.height < -16 { dismiss() }
        })
    }

    private var summary: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: notice.style.symbol)
                .foregroundStyle(notice.style.tint)
                .font(.body.weight(.semibold))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(notice.title)
                    .font(.subheadline.weight(.semibold))
                    .fixedSize(horizontal: false, vertical: true)
                if let message = notice.message {
                    Text(message)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var actions: some View {
        ForEach(notice.actions) { action in
            Button(action.title) {
                action.perform()
                dismiss()
            }
            .buttonStyle(.borderless)
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Palette.accent)
            .accessibilityIdentifier(action.identifier ?? "")
        }
    }

    private var closeButton: some View {
        Button(action: dismiss) {
            Image(systemName: "xmark")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.secondary)
                .frame(width: 24, height: 24)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("关闭提示")
    }
}
