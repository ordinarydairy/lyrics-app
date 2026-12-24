import SwiftUI

struct Onboarding: View {
    @Environment(AppModel.self) private var app
    @State private var step = 0

    var body: some View {
        let theme = Theme.light
        VStack(alignment: .leading, spacing: 14) {
            Text("Verse").font(LyricFont.sans.font(18, weight: 500))
            Spacer()
            Text(step == 0 ? "Human translations only" : "Translation language")
                .font(LyricFont.sans.font(32))
                .accessibilityAddTraits(.isHeader)
            Text(step == 0
                ? "If a lyric library has a translation a person wrote, Verse shows it. If not, the original stays."
                : "Verse prefers a human translation in this language. It will not machine-translate to fill a gap.")
                .foregroundStyle(Color(theme.muted))
                .fixedSize(horizontal: false, vertical: true)
            if step == 1 {
                VStack(spacing: 0) {
                    ForEach(Names.languages, id: \.id) { language in choice(language.id, language.label) }
                }
                .background(Color(theme.card), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .padding(.top, 8)
            }
            Spacer()
            HStack {
                if step == 1 { Button("Back") { step = 0 }.buttonStyle(PillStyle(theme: theme)) }
                Button(step == 0 ? "Continue" : "Start") {
                    if step == 0 { step = 1 } else { app.prefs.onboarded = true }
                }
                .buttonStyle(PillStyle(theme: theme, isMain: true))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(24)
        .foregroundStyle(Color(theme.ink))
        .background(Color(theme.from).ignoresSafeArea())
    }

    private func choice(_ id: String, _ label: String) -> some View {
        let isOn = app.prefs.language == id
        return Button { app.prefs.language = id } label: {
            HStack {
                Text(label)
                Spacer()
                if isOn { Image(systemName: "checkmark").font(.body.weight(.semibold)).foregroundStyle(Color.leaf(.light)) }
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 50)
            .background(isOn ? Color.leafSoft(.light) : .clear)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}
