import Foundation

/// The web player packed inside this app, with its signature checks (scripts/build-signed-player.js -> Resources/signed.html).
///
/// A page that comes from the server cannot check that server. So once a server has shown that it signs what it sends, this copy is
/// shown at the server's address instead of the server's page. A build without the file works as before.
public enum SignedPage {
    public static var file: URL? { Bundle.main.url(forResource: "signed", withExtension: "html") }

    /// Whether to start our copy: only for the very server that signed, never for one chosen afterwards.
    public static func applies(to origin: URL, signedOrigin: URL?) -> Bool {
        guard let signedOrigin else { return false }
        return PlayerURL.isSameOrigin(origin, as: signedOrigin)
    }

    /// While our copy is shown, the only top-level load allowed is the one this shell just started. Anything else the page does to
    /// its own address (a reload, a new query) would fetch the server's page: our copy is started again instead.
    public enum Step: Equatable { case allow, restart, cancel }
    public static func decide(_ url: URL, current origin: URL, ownLoad: Bool) -> Step {
        if ownLoad { return .allow }
        return PlayerURL.isSameOrigin(url, as: origin) && url.path.hasPrefix("/player") ? .restart : .cancel
    }
}
