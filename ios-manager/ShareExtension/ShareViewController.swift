import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// "Show on a screen" in the share sheet of Photos and Files: up to 50 photos and videos go straight to
/// the library of the server the app is on (POST /api/content), as the person signed in there (the app
/// keeps a copy of the session in the shared Keychain). Then the app opens "Which screens?" with them
/// (PendingUpload) the next time it comes to the front; a share extension cannot open its app itself.
final class ShareViewController: UIViewController {
    private let model = ShareModel()

    override func viewDidLoad() {
        super.viewDidLoad()
        let host = UIHostingController(rootView: ShareSheetView(model: model) { [weak self] in
            self?.extensionContext?.completeRequest(returningItems: nil)
        })
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)

        let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
        Task { await model.run(providers: Array(providers.prefix(Uploads.maxFiles))) }
    }
}

@MainActor
final class ShareModel: ObservableObject {
    @Published var text = L("ext_preparing")
    @Published var progress: Double?
    @Published var finished = false
    @Published var failed = false

    private let store = ServerStore()
    private let vault = SessionVault()

    func run(providers: [NSItemProvider]) async {
        guard let origin = store.current, let token = vault.token(for: origin) else { stop(L("share_sign_in_first")); return }
        let host = ServerStore.label(origin)
        if await Uploads.sessionValid(origin: origin, token: token) == false {
            vault.setToken(nil, for: origin)
            stop(L("share_sign_in_first")); return
        }
        if await Uploads.uploadsHidden(origin: origin, token: token) { stop(L("share_uploads_hidden")); return }

        var files: [Uploads.File] = []
        for p in providers { if let f = await Self.file(from: p) { files.append(f) } }
        defer { files.forEach { try? FileManager.default.removeItem(at: $0.url) } }
        guard !files.isEmpty else { stop(L("ext_nothing")); return }

        text = L("uploading", files.count)
        progress = 0
        do {
            let ids = try await Uploads.upload(files, origin: origin, token: token) { p in
                Task { @MainActor in self.progress = p }
            }
            progress = nil
            if !ids.isEmpty { PendingUpload(origin: origin, ids: ids, createdAt: Date()).save() }
            text = L("ext_done", ids.count, host)
            finished = true
        } catch Uploads.Failure.notSignedIn {
            vault.setToken(nil, for: origin)
            stop(L("share_sign_in_first"))
        } catch {
            stop(L("share_failed", error.localizedDescription))
        }
    }

    private func stop(_ message: String) {
        progress = nil
        text = message
        failed = true
        finished = true
    }

    /// The shared item as a file of our own (the provider's copy is removed when its callback returns).
    private static func file(from p: NSItemProvider) async -> Uploads.File? {
        let type: UTType
        if p.hasItemConformingToTypeIdentifier(UTType.movie.identifier) { type = .movie }
        else if p.hasItemConformingToTypeIdentifier(UTType.image.identifier) { type = .image }
        else { return nil }
        return await withCheckedContinuation { cont in
            p.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                guard let src = url else { cont.resume(returning: nil); return }
                let ext = src.pathExtension
                let dest = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + (ext.isEmpty ? "" : "." + ext))
                do { try FileManager.default.copyItem(at: src, to: dest) } catch { cont.resume(returning: nil); return }
                let base = (p.suggestedName?.isEmpty == false ? p.suggestedName! : "shared")
                let name = ext.isEmpty || base.lowercased().hasSuffix("." + ext.lowercased()) ? base : base + "." + ext
                let mime = UTType(filenameExtension: ext)?.preferredMIMEType ?? (type == .movie ? "video/mp4" : "image/jpeg")
                cont.resume(returning: Uploads.File(url: dest, name: name, mimeType: mime))
            }
        }
    }
}

struct ShareSheetView: View {
    @ObservedObject var model: ShareModel
    let close: () -> Void

    var body: some View {
        NavigationStack {
            VStack(spacing: 20) {
                Spacer()
                if let p = model.progress {
                    ProgressView(value: p).padding(.horizontal, 32)
                } else if !model.finished {
                    ProgressView()
                } else {
                    Image(systemName: model.failed ? "exclamationmark.circle" : "checkmark.circle")
                        .font(.system(size: 44))
                        .foregroundColor(model.failed ? .orange : .green)
                }
                Text(model.text).multilineTextAlignment(.center).padding(.horizontal, 24)
                Spacer()
            }
            .navigationTitle(L("share_label"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(model.finished ? L("done") : L("cancel"), action: close)
                }
            }
        }
    }
}
