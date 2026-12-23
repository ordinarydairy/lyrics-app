import SwiftUI
import WebKit

@main
struct VerseApp: App {
    var body: some Scene {
        WindowGroup {
            VerseWebView()
                .ignoresSafeArea()
        }
    }
}

struct VerseWebView: UIViewRepresentable {
    func makeUIView(context: Context) -> WKWebView {
        let view = WKWebView()
        view.scrollView.contentInsetAdjustmentBehavior = .never
        if let url = URL(string: "http://127.0.0.1:8787") {
            view.load(URLRequest(url: url))
        }
        return view
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
