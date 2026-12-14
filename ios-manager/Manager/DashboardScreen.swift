import SafariServices
import SwiftUI
import UIKit
import WebKit

/// The server's Simple view (<origin>/app#/) in a WKWebView, plus what a phone adds (android-admin
/// MainActivity):
///  - the photo/video picker is WKWebView's own (no photo-library permission needed);
///  - pages of other sites (Stripe, GitHub, guides elsewhere) open in Safari, never in here;
///  - single sign-on runs in the system browser sheet (SsoHandoff);
///  - photos shared from the Photos app arrive through the Share Extension, and the Simple view opens at
///    "Which screens?" with them (PendingUpload);
///  - swipe back walks the dashboard's own history.
/// The dashboard knows it is in here from the user agent ("ScreenTinkerManager/<v>", frontend/js/utils.js
/// inManagerApp) and stays in the Simple view; Advanced, Admin and Settings open in Safari through
/// window.STManager.
struct DashboardScreen: View {
    let origin: String
    @EnvironmentObject private var model: AppModel
    @StateObject private var state = DashboardState()

    var body: some View {
        ZStack {
            DashboardWebView(origin: origin, startRoute: model.startRoute, state: state, model: model)
                .ignoresSafeArea(.container, edges: .bottom)
            if state.offline {
                VStack(spacing: 16) {
                    Text(L("offline")).multilineTextAlignment(.center).foregroundColor(Theme.text)
                    Button(L("retry")) { state.retry?() }.buttonStyle(.borderedProminent)
                }
                .padding(32)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Theme.bg)
            }
            if let busy = state.busy {
                Text(busy)
                    .padding(.horizontal, 24).padding(.vertical, 16)
                    .background(Theme.surface.opacity(0.95))
                    .foregroundColor(.white)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
            }
        }
        .background(Theme.bg.ignoresSafeArea())
        .alert(state.alert ?? "", isPresented: Binding(get: { state.alert != nil }, set: { if !$0 { state.alert = nil } })) {
            Button("OK", role: .cancel) { state.alert = nil }
        }
    }
}

/// What the SwiftUI layer shows over the web view.
final class DashboardState: ObservableObject {
    @Published var offline = false
    @Published var busy: String?
    @Published var alert: String?
    var retry: (() -> Void)?
}

struct DashboardWebView: UIViewRepresentable {
    let origin: String
    let startRoute: String
    let state: DashboardState
    let model: AppModel

    func makeCoordinator() -> Coordinator { Coordinator(origin: origin, state: state, model: model) }

    func makeUIView(context: Context) -> WKWebView {
        let c = context.coordinator
        let config = WKWebViewConfiguration()
        // The default (persistent) store: the sign-in (localStorage, per origin) survives restarts, and
        // each saved server keeps its own.
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.applicationNameForUserAgent = "ScreenTinkerManager/" + Bridge.appVersion
        let ucc = config.userContentController
        ucc.addUserScript(WKUserScript(source: Bridge.script(version: Bridge.appVersion),
                                       injectionTime: .atDocumentStart, forMainFrameOnly: true))
        ucc.add(WeakMessageHandler(c), name: Bridge.handlerName)

        let web = WKWebView(frame: .zero, configuration: config)
        web.isOpaque = false
        web.backgroundColor = UIColor(red: 0x11 / 255, green: 0x18 / 255, blue: 0x27 / 255, alpha: 1)
        web.scrollView.backgroundColor = web.backgroundColor
        web.allowsBackForwardNavigationGestures = true
        web.navigationDelegate = c
        web.uiDelegate = c
        if #available(iOS 16.4, *) {
            #if DEBUG
            web.isInspectable = true
            #endif
        }
        c.webView = web
        state.retry = { [weak c] in c?.retry() }
        c.load(route: startRoute)
        return web
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        coordinator.mirrorSession()
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: Bridge.handlerName)
        coordinator.stop()
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        let origin: String
        let state: DashboardState
        let model: AppModel
        weak var webView: WKWebView?
        private let vault = SessionVault()
        private let sso = SsoHandoff()
        private var pageReady = false
        private var observers: [NSObjectProtocol] = []

        init(origin: String, state: DashboardState, model: AppModel) {
            self.origin = origin
            self.state = state
            self.model = model
            super.init()
            let nc = NotificationCenter.default
            observers.append(nc.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
                self?.maybeOpenPendingUpload()
            })
            // The Share Extension uploads as the person signed in here: keep its copy of the session
            // current whenever the app leaves the foreground (and after every page load).
            observers.append(nc.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
                self?.mirrorSession()
            })
        }

        func stop() {
            observers.forEach { NotificationCenter.default.removeObserver($0) }
            observers = []
        }

        func load(route: String) {
            guard let url = URL(string: origin + "/app" + route) else { return }
            pageReady = false
            webView?.load(URLRequest(url: url))
        }

        func retry() {
            state.offline = false
            if webView?.url == nil { load(route: "#/") } else { webView?.reload() }
        }

        // MARK: navigation

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url else { decisionHandler(.cancel); return }
            let scheme = url.scheme?.lowercased() ?? ""
            let mainFrame = action.targetFrame?.isMainFrame ?? true
            let same = ServerStore.sameOrigin(origin, url)

            // A single sign-on START must never run in here: identity providers refuse web views, and a
            // session begun here could not be finished in the browser. Hand it over.
            if same && mainFrame && Pkce.isStartPath(url.path) {
                decisionHandler(.cancel)
                startSso(path: url.path + (url.query.map { "?" + $0 } ?? ""))
                return
            }
            if same || ["about", "blob", "data"].contains(scheme) { decisionHandler(.allow); return }
            // Widgets, YouTube and other embeds inside the page are its own business.
            if !mainFrame && (scheme == "http" || scheme == "https") { decisionHandler(.allow); return }
            decisionHandler(.cancel)
            openOutside(url)
        }

        /// window.open / target=_blank: this server's pages here, anything else outside.
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = action.request.url {
                if ServerStore.sameOrigin(origin, url) { webView.load(action.request) } else { openOutside(url) }
            }
            return nil
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            pageReady = true
            state.offline = false
            mirrorSession()
            maybeOpenPendingUpload()
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            failed(error)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            failed(error)
        }

        private func failed(_ error: Error) {
            let e = error as NSError
            // A navigation this app cancelled itself (SSO, an outside link) is not "offline".
            if e.domain == NSURLErrorDomain && e.code == NSURLErrorCancelled { return }
            if e.domain == "WebKitErrorDomain" && e.code == 102 { return }      // frame load interrupted
            state.offline = true
        }

        /// iOS reclaimed the page's process (memory pressure, a long time in the background).
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            webView.reload()
        }

        private func openOutside(_ url: URL) {
            let scheme = url.scheme?.lowercased() ?? ""
            if scheme == "http" || scheme == "https" {
                let vc = SFSafariViewController(url: url)
                vc.preferredControlTintColor = UIColor(red: 0x3b / 255, green: 0x82 / 255, blue: 0xf6 / 255, alpha: 1)
                present(vc)
            } else if ["mailto", "tel", "sms", "facetime"].contains(scheme) {
                UIApplication.shared.open(url)
            }
        }

        private func present(_ vc: UIViewController, from rect: CGRect? = nil) {
            guard var top = webView?.window?.rootViewController else { return }
            while let next = top.presentedViewController { top = next }
            if let pop = vc.popoverPresentationController, let web = webView {
                pop.sourceView = web
                pop.sourceRect = rect ?? CGRect(x: web.bounds.midX, y: web.bounds.midY, width: 1, height: 1)
            }
            top.present(vc, animated: true)
        }

        // MARK: session, uploads

        /// Copy the dashboard's session (localStorage "token") into the shared Keychain for the Share
        /// Extension, or forget it once signed out. Only from a page of this server.
        func mirrorSession() {
            guard pageReady, let web = webView, let url = web.url, ServerStore.sameOrigin(origin, url) else { return }
            let origin = self.origin, vault = self.vault
            web.evaluateJavaScript("localStorage.getItem('token')") { result, error in
                guard error == nil else { return }
                vault.setToken(result as? String, for: origin)
            }
        }

        /// Photos the Share Extension uploaded for this server: open "Which screens?" with them.
        func maybeOpenPendingUpload() {
            guard pageReady, let p = PendingUpload.take(for: origin) else { return }
            load(route: p.route)
        }

        // MARK: single sign-on

        private func startSso(path: String) {
            sso.start(origin: origin, path: path, window: webView?.window) { [weak self] outcome in
                guard let self = self else { return }
                switch outcome {
                case .token(let token):
                    self.vault.setToken(token, for: self.origin)
                    // The same place the web login keeps it; /api/auth/me fills in the user on load.
                    let quoted = Bridge.jsString(token)
                    self.webView?.evaluateJavaScript(
                        "localStorage.setItem('token', \(quoted)); localStorage.removeItem('user'); location.hash = '#/'; location.reload();")
                case .providerError(let e):
                    let enc = e.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
                    self.load(route: "#/login?sso_error=" + enc)
                case .failed(let m):
                    self.state.alert = L("sso_failed", m)
                case .cancelled:
                    break
                }
            }
        }

        // MARK: window.STManager

        func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
            // The top frame of THIS server only: never a widget iframe, never a page that got in here.
            let so = message.frameInfo.securityOrigin
            guard message.frameInfo.isMainFrame,
                  ServerStore.sameOrigin(origin, scheme: so.protocol, host: so.host, port: so.port),
                  let call = Bridge.Call(message.body) else { return }
            switch call {
            case .openInBrowser(let url):
                if ServerStore.sameOrigin(origin, url) { openOutside(url) }
            case .startSso(let path):
                startSso(path: path)
            case .changeServer:
                model.showingServers = true
            case .shareText(let text):
                present(UIActivityViewController(activityItems: [text], applicationActivities: nil))
            case .shareScreenTo(let ids, let label, let token):
                model.share = .signedIn(origin: origin, token: token, deviceIds: ids, label: label)
            case .shareWithCode:
                model.share = .guest(target: nil, prefill: origin, message: nil)
            }
        }
    }
}

/// window.STManager in this app: the Android bridge's methods over a WebKit message handler. The two
/// that answer at once (version, shareCapabilities) are constants in the script; the rest post a
/// message the coordinator checks (Bridge.Call) and acts on. Nothing in here reads data.
enum Bridge {
    static let handlerName = "stmanager"

    static var appVersion: String {
        (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "1.0.0"
    }

    /// A JavaScript string literal for `s` (JSON-quoted).
    static func jsString(_ s: String) -> String {
        guard let d = try? JSONSerialization.data(withJSONObject: [s]), let a = String(data: d, encoding: .utf8) else { return "''" }
        return String(a.dropFirst().dropLast())
    }

    static func script(version: String) -> String {
        """
        (function () {
          if (window.STManager) return;
          var h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.\(handlerName);
          if (!h) return;
          function post(fn, args) { try { h.postMessage({ fn: fn, args: args || [] }); } catch (e) {} }
          var api = {
            openInBrowser: function (url) { post('openInBrowser', [String(url)]); },
            startSso: function (path) { post('startSso', [String(path)]); },
            changeServer: function () { post('changeServer'); },
            shareText: function (text) { post('shareText', [String(text)]); },
            version: function () { return \(jsString(version)); },
            shareScreenTo: function (ids, label, token) { post('shareScreenTo', [String(ids), String(label), String(token)]); },
            shareWithCode: function () { post('shareWithCode'); },
            shareCapabilities: function () { return 'screen'; }
          };
          Object.freeze(api);
          Object.defineProperty(window, 'STManager', { value: api, writable: false, configurable: false });
        })();
        """
    }

    /// A message from the page, checked: the same limits as android-admin ManagerBridge.
    enum Call: Equatable {
        case openInBrowser(URL)
        case startSso(String)
        case changeServer
        case shareText(String)
        case shareScreenTo(ids: [String], label: String, token: String)
        case shareWithCode

        init?(_ body: Any) {
            guard let o = body as? [String: Any], let fn = o["fn"] as? String else { return nil }
            let args = (o["args"] as? [Any])?.compactMap { $0 as? String } ?? []
            switch fn {
            case "openInBrowser":
                guard let s = args.first, let u = URL(string: s), ["http", "https"].contains(u.scheme?.lowercased() ?? "") else { return nil }
                self = .openInBrowser(u)
            case "startSso":
                guard let p = args.first, p.hasPrefix("/api/auth/"), p.count <= 512 else { return nil }
                self = .startSso(p)
            case "changeServer":
                self = .changeServer
            case "shareText":
                guard let t = args.first, !t.isEmpty, t.count <= 2000 else { return nil }
                self = .shareText(t)
            case "shareScreenTo":
                guard args.count == 3, args[2].count <= 4096, !args[2].isEmpty, args[0].count <= 8192,
                      let d = args[0].data(using: .utf8),
                      let raw = (try? JSONSerialization.jsonObject(with: d)) as? [Any] else { return nil }
                let ids = Array(raw.compactMap { $0 as? String }.filter(ShareProtocol.isID).prefix(50))
                guard !ids.isEmpty else { return nil }
                self = .shareScreenTo(ids: ids, label: String(args[1].prefix(200)), token: args[2])
            case "shareWithCode":
                self = .shareWithCode
            default:
                return nil
            }
        }
    }
}

/// WKUserContentController keeps its handlers strongly; this breaks the cycle with the coordinator.
final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(ucc, didReceive: message)
    }
}
