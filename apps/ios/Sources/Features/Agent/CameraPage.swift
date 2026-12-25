import SwiftUI
import UIKit

extension View {
    /// The system's camera takes the whole screen. In a sheet its black page would end above the home indicator.
    func camera(isPresented: Binding<Bool>, onDismiss: (() -> Void)? = nil, onCapture: @escaping (UIImage) -> Void) -> some View {
        fullScreenCover(isPresented: isPresented, onDismiss: onDismiss) { CameraPage(onCapture: onCapture).ignoresSafeArea() }
    }
}

struct CameraPage: UIViewControllerRepresentable {
    /// Asking loads a system framework each time, so menus that are built with their page ask once.
    static let isAvailable = UIImagePickerController.isSourceTypeAvailable(.camera)

    let onCapture: (UIImage) -> Void
    @Environment(\.dismiss) private var dismiss

    func makeCoordinator() -> Coordinator { Coordinator(parent: self) }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}

    final class Coordinator: NSObject, UINavigationControllerDelegate, UIImagePickerControllerDelegate {
        let parent: CameraPage
        init(parent: CameraPage) { self.parent = parent }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let img = info[.originalImage] as? UIImage {
                parent.onCapture(img)
            }
            parent.dismiss()
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            parent.dismiss()
        }
    }
}
