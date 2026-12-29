import Foundation

/// What the setup screen stores. The pairing is NOT here — it lives in the Keychain (IdentityStore).
public final class Settings {
    public enum Orientation: String, CaseIterable, Identifiable {
        case any, landscape, portrait
        public var id: String { rawValue }
        public var label: String {
            switch self {
            case .any: return "Follow the device"
            case .landscape: return "Landscape"
            case .portrait: return "Portrait"
            }
        }
    }

    private let defaults: UserDefaults
    public init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    public var serverOrigin: URL? {
        get { defaults.string(forKey: "serverOrigin").flatMap(URL.init(string:)) }
        set { defaults.set(newValue?.absoluteString, forKey: "serverOrigin") }
    }

    /// The server that has shown it signs what it sends. While it is the one we show, the app starts its own copy of the player,
    /// which checks that (SignedPage). A person choosing another server starts over.
    public var signedOrigin: URL? {
        get { defaults.string(forKey: "signedOrigin").flatMap(URL.init(string:)) }
        set { defaults.set(newValue?.absoluteString, forKey: "signedOrigin") }
    }

    public var orientation: Orientation {
        get { Orientation(rawValue: defaults.string(forKey: "orientation") ?? "") ?? .any }
        set { defaults.set(newValue.rawValue, forKey: "orientation") }
    }
}
