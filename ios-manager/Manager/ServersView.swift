import SwiftUI

/// "Your servers" (android-admin ServerActivity): every ScreenTinker this phone manages, which one is in
/// use, and adding another (screentinker.com or the person's own). On first run only the add form shows.
/// A new server is checked before it is saved: it must answer /api/status like a ScreenTinker and run 3.0
/// or newer (the Simple view this app shows arrived in 3.0).
struct ServersView: View {
    @EnvironmentObject private var model: AppModel
    @Environment(\.dismiss) private var dismiss

    private enum Choice: Hashable { case hosted, own }

    @State private var choice: Choice = .hosted
    @State private var address = ""
    @State private var status: String?
    @State private var checking = false
    @State private var confirmRemove: String?
    @State private var confirmDelete: String?
    @FocusState private var addressFocused: Bool

    private var saved: [String] { model.store.list }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(L("server_title")).font(.title.bold()).foregroundColor(Theme.text)
                    Text(L("server_subtitle")).foregroundColor(Theme.textSecondary)
                }
                .padding(.bottom, 8)

                if !saved.isEmpty {
                    Text(L("servers_title")).font(.headline).foregroundColor(Theme.text)
                    ForEach(saved, id: \.self) { origin in savedRow(origin) }
                }

                Text(saved.isEmpty ? L("server_question") : L("servers_add"))
                    .font(.headline).foregroundColor(Theme.text).padding(.top, saved.isEmpty ? 0 : 12)

                Picker("", selection: $choice) {
                    Text(L("server_hosted")).tag(Choice.hosted)
                    Text(L("server_own")).tag(Choice.own)
                }
                .pickerStyle(.segmented)
                .onChange(of: choice) { c in
                    status = nil
                    addressFocused = c == .own
                }

                if choice == .own {
                    TextField(L("server_url_hint"), text: $address)
                        .keyboardType(.URL)
                        .textContentType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.go)
                        .onSubmit(connect)
                        .focused($addressFocused)
                        .padding(12)
                        .background(Theme.input)
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Theme.border))
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .foregroundColor(Theme.text)
                }

                Button(action: connect) {
                    HStack {
                        if checking { ProgressView().tint(.white) }
                        Text(L("server_connect")).bold()
                    }
                    .frame(maxWidth: .infinity, minHeight: 48)
                }
                .buttonStyle(.borderedProminent)
                .disabled(checking)

                if let s = status {
                    Text(s).foregroundColor(Theme.textSecondary).font(.callout)
                }

                // Present on a meeting-room screen: no account, no saved server needed.
                VStack(alignment: .leading, spacing: 6) {
                    Button {
                        model.share = .guest(target: nil, prefill: model.origin, message: nil)
                    } label: {
                        Label(L("gs_entry_button"), systemImage: "rectangle.on.rectangle")
                            .frame(maxWidth: .infinity, minHeight: 48)
                    }
                    .buttonStyle(.bordered)
                    Text(L("gs_entry_button_hint")).font(.footnote).foregroundColor(Theme.textSecondary)
                }
                .padding(.top, 24)
            }
            .padding(20)
        }
        .background(Theme.bg.ignoresSafeArea())
        .toolbar {
            if model.origin != nil {
                ToolbarItem(placement: .cancellationAction) { Button(L("cancel")) { dismiss() } }
            }
        }
        .onAppear {
            // With screentinker.com already saved, adding another server is almost certainly one's own.
            if saved.contains(ServerStore.hosted) { choice = .own }
        }
        .confirmationDialog(confirmRemove.map { L("servers_remove_confirm", ServerStore.label($0)) } ?? "",
                            isPresented: Binding(get: { confirmRemove != nil }, set: { if !$0 { confirmRemove = nil } }),
                            titleVisibility: .visible) {
            Button(L("servers_remove"), role: .destructive) {
                if let o = confirmRemove { model.removed(o) }
                confirmRemove = nil
            }
            Button(L("cancel"), role: .cancel) { confirmRemove = nil }
        }
        .alert(L("servers_delete_account"),
               isPresented: Binding(get: { confirmDelete != nil }, set: { if !$0 { confirmDelete = nil } })) {
            Button(L("cancel"), role: .cancel) { confirmDelete = nil }
            Button(L("servers_delete_account_continue")) {
                if let o = confirmDelete { model.use(o, route: AppModel.deleteAccountRoute) }
                confirmDelete = nil
            }
        } message: {
            Text(confirmDelete.map { L("servers_delete_account_confirm", ServerStore.label($0)) } ?? "")
        }
    }

    @ViewBuilder
    private func savedRow(_ origin: String) -> some View {
        let current = origin == model.origin
        HStack(alignment: .center) {
            VStack(alignment: .leading, spacing: 4) {
                Text(ServerStore.label(origin)).bold().foregroundColor(Theme.text)
                Text(current ? "✓ " + L("servers_in_use") : origin)
                    .font(.footnote)
                    .foregroundColor(current ? Theme.accent : Theme.textSecondary)
                // App Store guideline 5.1.1(v): deleting the account must be startable from inside the
                // app. The steps are the server's (#/delete-account in the dashboard), so the password /
                // two-factor / single sign-on checks are exactly the dashboard's.
                Button(L("servers_delete_account")) { confirmDelete = origin }
                    .font(.footnote)
                    .underline()
                    .foregroundColor(Theme.textSecondary)
                    .buttonStyle(.plain)
                    .padding(.top, 4)
            }
            Spacer()
            Button(L("servers_remove")) { confirmRemove = origin }
                .foregroundColor(Theme.textSecondary)
                .buttonStyle(.plain)
        }
        .padding(14)
        .background(Theme.surface)
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .contentShape(Rectangle())
        .onTapGesture { if !current { model.use(origin) } }
    }

    private func connect() {
        let origin: String?
        if choice == .own { origin = ServerStore.normalize(address) } else { origin = ServerStore.hosted }
        guard let o = origin else { status = L("server_bad_url"); return }
        if saved.contains(o) {
            if o == model.origin { status = L("server_already_added", ServerStore.label(o)); return }
            model.use(o)
            return
        }
        checking = true
        status = L("server_checking", o)
        Task {
            let error = await ServerCheck.problem(with: o)
            await MainActor.run {
                checking = false
                if let e = error { status = e } else { model.use(o) }
            }
        }
    }
}

/// Is this a ScreenTinker 3.0 or newer? Nil when it is; otherwise the words to show.
enum ServerCheck {
    static func problem(with origin: String) async -> String? {
        guard let url = URL(string: origin + "/api/status") else { return L("server_bad_url") }
        var req = URLRequest(url: url, timeoutInterval: 8)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        guard let r = try? await URLSession.shared.data(for: req) else { return L("server_unreachable", origin) }
        return verdict(r.0, origin: origin)
    }

    /// The /api/status body -> nil (fine) or why not.
    static func verdict(_ data: Data, origin: String) -> String? {
        guard let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            return L("server_not_screentinker", origin)
        }
        let version = (json["version"] as? String) ?? ""
        let major = Int(version.split(separator: ".").first ?? "")
        guard (json["status"] as? String) == "ok", let m = major else { return L("server_not_screentinker", origin) }
        if m < 3 { return L("server_too_old", origin, version) }
        return nil
    }
}
