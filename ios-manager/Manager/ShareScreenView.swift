import ReplayKit
import SwiftUI
import VisionKit

/// "Share my screen" (android-admin GuestShareActivity): the phone's screen on a ScreenTinker screen.
///  - Without an account: the QR on a meeting-room screen (scanned here, or the /share page's
///    screentinker://share link), or the address and code typed by hand.
///  - Signed in: the screens the person picked in the Simple view (window.STManager.shareScreenTo).
///
/// The server comes from the link or what was typed, never from a saved account, so it is validated
/// (ShareLink) and SHOWN, "Share your screen to <host>?", before anything is captured. Nothing starts
/// without that tap, then iOS's own "Start Broadcast". The code is spent only after both, by the
/// Broadcast Extension, which takes the confirmed start from the shared Keychain (PendingShare).
struct ShareScreenView: View {
    let request: ShareRequest
    @Environment(\.dismiss) private var dismiss

    private enum Step: Equatable { case entry, confirm, start, live }

    @State private var step: Step = .entry
    @State private var target: ShareLink.Target?
    @State private var message: String?
    @State private var address = ""
    @State private var code = ""
    @State private var name = UserDefaults.standard.string(forKey: "guest_share.name") ?? ""
    @State private var status: ShareStatus?
    @State private var scanning = false
    @State private var startedAt: Date?

    private let vault = SessionVault()
    private let tick = Timer.publish(every: 1, on: .main, in: .common).autoconnect()

    private var signedIn: (origin: String, token: String, ids: [String], label: String)? {
        if case .signedIn(let o, let t, let ids, let l) = request { return (o, t, ids, l) }
        return nil
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                switch step {
                case .entry: entry
                case .confirm: confirm
                case .start: start
                case .live: live
                }
            }
            .padding(20)
        }
        .background(Theme.bg.ignoresSafeArea())
        .navigationTitle(L("gs_title"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button(step == .live ? L("done") : L("cancel")) {
                    if step != .live { vault.clearPendingShare() }
                    dismiss()
                }
            }
        }
        .onAppear(perform: setUp)
        .onReceive(tick) { _ in poll() }
        .sheet(isPresented: $scanning) {
            QRScanner { payload in
                scanning = false
                if let t = ShareLink.parse(payload) { target = t; message = nil; step = .confirm }
                else { message = L("gs_bad_link") }
            }
            .ignoresSafeArea()
        }
    }

    // MARK: steps

    @ViewBuilder private var entry: some View {
        Text(L("gs_entry_lead")).foregroundColor(Theme.textSecondary)
        messageView
        if QRScanner.available {
            Button { scanning = true } label: {
                Label(L("gs_scan"), systemImage: "qrcode.viewfinder").frame(maxWidth: .infinity, minHeight: 48)
            }
            .buttonStyle(.borderedProminent)
        }
        Text(L("gs_or_type")).font(.headline).foregroundColor(Theme.text).padding(.top, 12)
        field(L("gs_address_hint"), text: $address, url: true)
        field(L("gs_code_hint"), text: $code, url: false)
        Button(L("gs_continue")) {
            let origin = ShareLink.normaliseOrigin(address, typed: true)
            let c = ShareLink.normaliseCode(code)
            if origin == nil { message = L("gs_bad_address"); return }
            if c == nil { message = L("gs_bad_code"); return }
            message = nil
            target = ShareLink.Target(origin: origin!, host: ShareLink.displayHost(origin!), code: c)
            step = .confirm
        }
        .frame(maxWidth: .infinity, minHeight: 48)
        .buttonStyle(.bordered)
    }

    @ViewBuilder private var confirm: some View {
        if let t = target {
            Text(L("gs_confirm_title")).font(.title2.bold()).foregroundColor(Theme.text)
            // The host, big and plain: this is where the screen will go.
            Text(t.host).font(.title.bold()).foregroundColor(Theme.accent).accessibilityLabel(t.host)
            if let si = signedIn { Text(L("gs_confirm_screens", si.label)).foregroundColor(Theme.textSecondary) }
            messageView
            if signedIn == nil {
                if let dc = t.displayCode {
                    Text(L("gs_confirm_code", dc)).foregroundColor(Theme.textSecondary)
                } else {
                    field(L("gs_code_hint"), text: $code, url: false)
                }
                field(L("gs_name_hint"), text: $name, url: false)
            }
            Text(L("gs_confirm_explain")).foregroundColor(Theme.textSecondary)
            Button(action: confirmed) {
                Text(L("gs_share")).bold().frame(maxWidth: .infinity, minHeight: 48)
            }
            .buttonStyle(.borderedProminent)
        }
    }

    /// iOS starts a screen broadcast only from its own button: shown here, labelled, right after the
    /// person confirmed the host.
    @ViewBuilder private var start: some View {
        Text(L("gs_confirm_title")).font(.title2.bold()).foregroundColor(Theme.text)
        Text(target?.host ?? "").font(.title.bold()).foregroundColor(Theme.accent)
        messageView
        Text(L("bc_tap_start")).foregroundColor(Theme.textSecondary)
        HStack {
            Spacer()
            BroadcastPicker()
                .frame(width: 72, height: 72)
                .background(Theme.accent)
                .clipShape(Circle())
            Spacer()
        }
        .padding(.vertical, 12)
        Text(L("bc_start_note")).font(.footnote).foregroundColor(Theme.textSecondary)
    }

    @ViewBuilder private var live: some View {
        if let s = status {
            Text(L("gs_live_title", s.screenName.isEmpty ? s.host : s.screenName)).font(.title2.bold()).foregroundColor(Theme.text)
            Text(s.stateText).foregroundColor(Theme.textSecondary)
            if let n = s.noticeText { Text(n).foregroundColor(Theme.textSecondary) }
            Button(role: .destructive) {
                ShareStatus.requestStop()
            } label: {
                Text(L("gs_stop")).bold().frame(maxWidth: .infinity, minHeight: 48)
            }
            .buttonStyle(.borderedProminent)
            .tint(Theme.danger)
            Text(L("bc_stop_note")).font(.footnote).foregroundColor(Theme.textSecondary)
        }
    }

    @ViewBuilder private var messageView: some View {
        if let m = message { Text(m).foregroundColor(Theme.danger) }
    }

    private func field(_ hint: String, text: Binding<String>, url: Bool) -> some View {
        TextField(hint, text: text)
            .keyboardType(url ? .URL : .asciiCapable)
            .textInputAutocapitalization(url ? .never : .characters)
            .autocorrectionDisabled()
            .padding(12)
            .background(Theme.input)
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(Theme.border))
            .clipShape(RoundedRectangle(cornerRadius: 10))
            .foregroundColor(Theme.text)
    }

    // MARK: actions

    private func setUp() {
        // A share already running (from an earlier visit): show it, never start a second one.
        // (The extension refreshes updatedAt every few seconds while it runs.)
        if let s = ShareStatus.read(), s.active, Date().timeIntervalSince(s.updatedAt) < 10 {
            status = s
            target = nil
            step = .live
            return
        }
        switch request {
        case .signedIn(let origin, _, _, _):
            target = ShareLink.Target(origin: origin, host: ShareLink.displayHost(origin), code: nil)
            step = .confirm
        case .guest(let t, let prefill, let msg):
            message = msg
            address = prefill ?? ServerStore().current ?? ""
            if let t = t { target = t; step = .confirm } else { step = .entry }
        }
    }

    /// The person said yes to this host: hand the start to the extension, then iOS's button.
    private func confirmed() {
        guard let t = target else { return }
        let pending: PendingShare
        if let si = signedIn {
            pending = PendingShare(kind: .signedIn, origin: si.origin, code: nil, name: nil, token: si.token,
                                   deviceIds: si.ids, label: si.label, createdAt: Date())
        } else {
            guard let c = t.code ?? ShareLink.normaliseCode(code) else { message = L("gs_bad_code"); return }
            let n = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(40))
            UserDefaults.standard.set(n, forKey: "guest_share.name")
            target = t.with(code: c)
            pending = PendingShare(kind: .guest, origin: t.origin, code: c, name: n, token: nil, deviceIds: nil,
                                   label: nil, createdAt: Date())
        }
        guard pending.isUsable else { message = L("gs_bad_link"); return }
        ShareStatus.clear()
        vault.setPendingShare(pending)
        message = nil
        startedAt = Date()
        step = .start
    }

    /// Once a second while the sheet is open: what the Broadcast Extension reports.
    private func poll() {
        guard step == .start || step == .live else { return }
        guard let s = ShareStatus.read() else {
            // Not started within the pending start's lifetime: it is gone; offer the button again.
            if step == .start, let at = startedAt, Date().timeIntervalSince(at) > PendingShare.maxAge {
                message = L("bc_expired")
                step = target == nil ? .entry : .confirm
            }
            return
        }
        status = s
        if s.active {
            step = .live
        } else {
            message = ShareStatus.endText(s.ended ?? "", host: s.host)
            ShareStatus.clear()
            // The code was spent (or refused): the next try needs the one on screen now.
            if signedIn == nil { target = target?.with(code: nil) }
            step = signedIn == nil ? (target == nil ? .entry : .confirm) : .confirm
        }
    }
}

/// iOS's own "start a screen broadcast" button, aimed at this app's Broadcast Extension.
struct BroadcastPicker: UIViewRepresentable {
    static var extensionID: String { (Bundle.main.bundleIdentifier ?? "com.screentinker.manager") + ".broadcast" }

    func makeUIView(context: Context) -> RPSystemBroadcastPickerView {
        let v = RPSystemBroadcastPickerView(frame: CGRect(x: 0, y: 0, width: 72, height: 72))
        v.preferredExtension = Self.extensionID
        v.showsMicrophoneButton = false
        for case let b as UIButton in v.subviews { b.imageView?.tintColor = .white }
        return v
    }

    func updateUIView(_ uiView: RPSystemBroadcastPickerView, context: Context) {}
}

/// The meeting-room screen's QR, read with VisionKit's scanner (iOS 16, A12 or newer).
struct QRScanner: UIViewControllerRepresentable {
    let found: (String) -> Void

    @MainActor static var available: Bool { DataScannerViewController.isSupported && DataScannerViewController.isAvailable }

    func makeCoordinator() -> Coordinator { Coordinator(found: found) }

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let vc = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])],
                                           qualityLevel: .balanced, recognizesMultipleItems: false,
                                           isHighFrameRateTrackingEnabled: false, isHighlightingEnabled: true)
        vc.delegate = context.coordinator
        try? vc.startScanning()
        return vc
    }

    func updateUIViewController(_ vc: DataScannerViewController, context: Context) {}

    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        let found: (String) -> Void
        private var done = false
        init(found: @escaping (String) -> Void) { self.found = found }

        func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
            guard !done else { return }
            for item in items {
                if case .barcode(let b) = item, let s = b.payloadStringValue {
                    done = true
                    scanner.stopScanning()
                    found(s)
                    return
                }
            }
        }
    }
}
