import SwiftUI

@main
struct ManagerApp: App {
    @StateObject private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(model)
                .onOpenURL { model.open(url: $0) }
                .preferredColorScheme(.dark)
        }
    }
}

/// What the app shows (the Simple view of the server in use, or "Your servers") and the sheets on top.
/// Used from the UI only (main thread).
final class AppModel: ObservableObject {
    let store = ServerStore()

    /// The server whose Simple view is showing; nil on first run.
    @Published private(set) var origin: String?
    /// Bumped to make the dashboard load `startRoute` afresh (a switch, a route from "Your servers").
    @Published private(set) var loadID = UUID()
    private(set) var startRoute = "#/"

    @Published var showingServers = false
    /// Bumped on every change to the saved list, so "Your servers" redraws.
    @Published private(set) var serversChanged = 0
    @Published var share: ShareRequest?

    init() {
        origin = store.current
    }

    /// Use this server (saving it if new) and open it, at `route` when one is given.
    func use(_ origin: String, route: String = "#/") {
        store.set(origin)
        serversChanged += 1
        self.origin = origin
        startRoute = Self.allowedRoute(route)
        loadID = UUID()
        showingServers = false
    }

    /// After "Remove": the next saved server takes over, or first run.
    func removed(_ origin: String) {
        let wasCurrent = origin == self.origin
        store.remove(origin)
        serversChanged += 1
        if wasCurrent {
            if let next = store.current { use(next) } else { self.origin = nil }
        }
    }

    /// Where the dashboard opens: home, or a route "Your servers" asked for (allowlisted).
    static func allowedRoute(_ route: String) -> String {
        route == deleteAccountRoute ? route : "#/"
    }

    /// The server's "Delete my account" page (frontend/js/views/delete-account.js).
    static let deleteAccountRoute = "#/delete-account"

    /// screentinker://share?server=…&code=… (the /share page's "use the app" link).
    func open(url: URL) {
        guard url.scheme?.lowercased() == ShareLink.scheme else { return }
        if let target = ShareLink.parse(url.absoluteString) {
            share = .guest(target: target, prefill: nil, message: nil)
        } else {
            share = .guest(target: nil, prefill: nil, message: L("gs_bad_link"))
        }
    }
}

/// The "Share my screen" sheet and what started it.
enum ShareRequest: Identifiable {
    /// No account: a link's target (or none: scan / type), the address to prefill, a message to show.
    case guest(target: ShareLink.Target?, prefill: String?, message: String?)
    /// From the Simple view: the screens the person picked, with their session on this server.
    case signedIn(origin: String, token: String, deviceIds: [String], label: String)

    var id: String {
        switch self {
        case .guest(let t, let p, _): return "guest:\(t?.origin ?? p ?? "")"
        case .signedIn(let o, _, let ids, _): return "signed:\(o):\(ids.joined(separator: ","))"
        }
    }
}

struct RootView: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        Group {
            if let origin = model.origin {
                DashboardScreen(origin: origin)
                    .id(model.loadID)
                    .sheet(isPresented: $model.showingServers) {
                        NavigationStack { ServersView() }
                    }
            } else {
                NavigationStack { ServersView() }
            }
        }
        .sheet(item: $model.share) { request in
            NavigationStack { ShareScreenView(request: request) }
        }
        .background(Theme.bg.ignoresSafeArea())
        .tint(Theme.accent)
    }
}

/// The dashboard's dark palette (android-admin res/values/colors.xml).
enum Theme {
    static let bg = hex(0x111827)
    static let surface = hex(0x1E293B)
    static let input = hex(0x0F172A)
    static let border = hex(0x334155)
    static let text = hex(0xF1F5F9)
    static let textSecondary = hex(0x94A3B8)
    static let accent = hex(0x3B82F6)
    static let danger = hex(0xEF4444)

    private static func hex(_ v: Int) -> Color {
        Color(red: Double((v >> 16) & 0xff) / 255, green: Double((v >> 8) & 0xff) / 255, blue: Double(v & 0xff) / 255)
    }
}
