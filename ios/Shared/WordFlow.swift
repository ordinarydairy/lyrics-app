import SwiftUI

/// Words in a row that wrap like text, so that each one can move by itself.
struct WordFlow: Layout {
    var align: LyricAlign
    var spacing: CGFloat = 0

    private struct Row { var items: [(index: Int, size: CGSize, baseline: CGFloat)] = []; var width: CGFloat = 0; var above: CGFloat = 0; var below: CGFloat = 0 }

    private func rows(_ width: CGFloat, _ subviews: Subviews) -> [Row] {
        var rows = [Row()]
        for (i, view) in subviews.enumerated() {
            let size = view.dimensions(in: ProposedViewSize(width: width, height: nil))
            if rows[rows.count - 1].width + size.width > width + 0.5, !rows[rows.count - 1].items.isEmpty { rows.append(Row()) }
            let baseline = size[.firstTextBaseline]
            var row = rows[rows.count - 1]
            row.items.append((i, CGSize(width: size.width, height: size.height), baseline))
            row.width += size.width
            row.above = max(row.above, baseline)
            row.below = max(row.below, size.height - baseline)
            rows[rows.count - 1] = row
        }
        return rows
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = rows(proposal.width ?? .infinity, subviews)
        let height = rows.reduce(0) { $0 + $1.above + $1.below } + spacing * CGFloat(rows.count - 1)
        return CGSize(width: proposal.width ?? rows.map(\.width).max() ?? 0, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in rows(bounds.width, subviews) {
            let spare = bounds.width - row.width
            var x = bounds.minX + (align == .start ? 0 : align == .center ? spare / 2 : spare)
            for item in row.items {
                subviews[item.index].place(at: CGPoint(x: x, y: y + row.above - item.baseline), proposal: ProposedViewSize(item.size))
                x += item.size.width
            }
            y += row.above + row.below + spacing
        }
    }
}
