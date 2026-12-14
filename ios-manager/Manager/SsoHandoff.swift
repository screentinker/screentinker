import AuthenticationServices
import CryptoKit
import Foundation
import UIKit

/// Single sign-on for the app (android-admin SsoHandoff). Google and most identity providers refuse to
/// sign in inside a web view, so the round trip runs in the system browser sheet
/// (ASWebAuthenticationSession) and the session comes back over a PKCE-style hand-off (server:
/// routes/auth.js /sso/app-exchange):
///
///  1. A random verifier stays in this app; only SHA-256(verifier) goes out, as ?app_challenge= on the
///     server's own SSO start URL.
///  2. The server ends the login at screentinker-manager://sso?code=<single use, 2 minutes>, which the
///     authentication session catches (no URL type is registered for it, so no other app can).
///  3. code + verifier -> session token. A code without the verifier is useless.
enum Pkce {
    static let callbackScheme = "screentinker-manager"

    /// 32 random bytes, base64url: 43 characters (the server accepts 43...128).
    static func verifier() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        if SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) != errSecSuccess {
            bytes = (0..<32).map { _ in UInt8.random(in: 0...255) }
        }
        return base64url(Data(bytes))
    }

    static func challenge(for verifier: String) -> String {
        base64url(Data(SHA256.hash(data: Data(verifier.utf8))))
    }

    static func base64url(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    /// The start URL on `origin` for `path`, or nil when the path is not an /api/auth/ start.
    static func startURL(origin: String, path: String, challenge: String) -> URL? {
        guard path.hasPrefix("/api/auth/"), !path.contains("://"), !path.contains("\\") else { return nil }
        let sep = path.contains("?") ? "&" : "?"
        return URL(string: origin + path + sep + "app_challenge=" + challenge)
    }

    /// A start path as the dashboard's buttons carry it: /api/auth/(oidc|saml)/<slug>/start.
    static func isStartPath(_ path: String) -> Bool {
        path.range(of: "^/api/auth/(oidc|saml)/[a-z0-9-]+/start$", options: .regularExpression) != nil
    }

    /// What came back: the code, or the provider's / server's error.
    enum Return: Equatable { case code(String), error(String), invalid }

    static func parseReturn(_ url: URL) -> Return {
        guard url.scheme?.lowercased() == callbackScheme, url.host?.lowercased() == "sso",
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return .invalid }
        func value(_ n: String) -> String? { items.first(where: { $0.name == n })?.value }
        if let e = value("error") ?? value("sso_error") { return .error(String(e.prefix(100))) }
        if let c = value("code"), !c.isEmpty, c.count <= 100 { return .code(c) }
        return .invalid
    }
}

/// One sign-in at a time, owned by the dashboard's coordinator.
final class SsoHandoff: NSObject, ASWebAuthenticationPresentationContextProviding {
    enum Outcome {
        case token(String)
        case providerError(String)
        case failed(String)
        case cancelled
    }

    private var session: ASWebAuthenticationSession?
    private weak var anchor: UIWindow?

    /// Opens the provider for `path` on `origin`; `done` runs on the main thread.
    func start(origin: String, path: String, window: UIWindow?, done: @escaping (Outcome) -> Void) {
        let verifier = Pkce.verifier()
        guard let url = Pkce.startURL(origin: origin, path: path, challenge: Pkce.challenge(for: verifier)) else { return }
        anchor = window
        let s = ASWebAuthenticationSession(url: url, callbackURLScheme: Pkce.callbackScheme) { [weak self] callback, error in
            self?.session = nil
            if let e = error as? ASWebAuthenticationSessionError, e.code == .canceledLogin {
                DispatchQueue.main.async { done(.cancelled) }
                return
            }
            guard let cb = callback else {
                DispatchQueue.main.async { done(.failed(error?.localizedDescription ?? "")) }
                return
            }
            switch Pkce.parseReturn(cb) {
            case .error(let e): DispatchQueue.main.async { done(.providerError(e)) }
            case .invalid: DispatchQueue.main.async { done(.failed("")) }
            case .code(let code):
                Task {
                    let outcome = await Self.exchange(origin: origin, code: code, verifier: verifier)
                    await MainActor.run { done(outcome) }
                }
            }
        }
        s.presentationContextProvider = self
        // Keep the browser's own sign-ins: someone already signed in to their identity provider is not
        // asked again.
        s.prefersEphemeralWebBrowserSession = false
        session = s
        if !s.start() { session = nil; done(.failed("")) }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        anchor ?? ASPresentationAnchor()
    }

    /// Swap the code for a session token. Single use on the server, whatever happens.
    static func exchange(origin: String, code: String, verifier: String) async -> Outcome {
        guard let url = URL(string: origin + "/api/auth/sso/app-exchange") else { return .failed("") }
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["code": code, "verifier": verifier])
        guard let r = try? await URLSession.shared.data(for: req) else { return .failed(L("offline")) }
        let status = (r.1 as? HTTPURLResponse)?.statusCode ?? 0
        let json = (try? JSONSerialization.jsonObject(with: r.0)) as? [String: Any]
        guard (200..<300).contains(status) else {
            let e = (json?["error"] as? String) ?? "HTTP \(status)"
            return .failed(e)
        }
        guard let token = json?["token"] as? String, !token.isEmpty else { return .failed("no session in the answer") }
        return .token(token)
    }
}
