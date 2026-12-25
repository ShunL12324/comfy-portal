import SwiftUI

/// Snapshot the item identifiers along with the displayed impact. An incoming
/// result or a catalog refresh cannot change what a pending Delete will do.
protocol PortalRemoval {
    var title: String { get }
    var message: String { get }
}

extension View {
    func confirmRemoval<T: PortalRemoval>(_ target: Binding<T?>, onConfirm: @escaping (T) -> Void) -> some View {
        alert(
            target.wrappedValue?.title ?? "Delete Item?",
            isPresented: Binding(get: { target.wrappedValue != nil }, set: { if !$0 { target.wrappedValue = nil } }),
            presenting: target.wrappedValue
        ) { removal in
            Button("Delete", role: .destructive) {
                PortalHaptics.warning()
                onConfirm(removal)
            }
            Button("Cancel", role: .cancel) {}
        } message: { removal in
            Text(verbatim: removal.message)
        }
    }
}
