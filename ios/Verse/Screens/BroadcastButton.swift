import ReplayKit
import SwiftUI

/// The button of iOS that opens its broadcast sheet. Only a tap on it can start a broadcast, so it lies unseen over a row
/// that says what it does.
struct BroadcastButton: UIViewRepresentable {
    let label: String

    func makeUIView(context: Context) -> Cover { Cover() }

    func updateUIView(_ view: Cover, context: Context) {
        view.label = label
        view.setNeedsLayout()
    }

    final class Cover: UIView {
        private let picker = RPSystemBroadcastPickerView(frame: .zero)
        var label = ""

        override init(frame: CGRect) {
            super.init(frame: frame)
            picker.preferredExtension = Bundle.main.bundleIdentifier.map { "\($0).sound" }
            picker.showsMicrophoneButton = false
            addSubview(picker)
        }

        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        override func layoutSubviews() {
            super.layoutSubviews()
            picker.frame = bounds
            for case let button as UIButton in picker.subviews {
                button.frame = picker.bounds
                button.imageView?.alpha = 0
                button.tintColor = .clear
                button.accessibilityLabel = label
            }
        }
    }
}
