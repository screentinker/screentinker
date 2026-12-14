import Foundation
import Security

/// The Keychain items the app and its extensions share (group in Info.plist STKeychainGroup):
///  - the dashboard's session token per server, mirrored from the web view's localStorage by the app, so
///    the Share Extension can upload as the signed-in person (the extension cannot read the web view);
///  - the one pending "Share my screen" start the app hands to the Broadcast Extension.
/// AfterFirstUnlockThisDeviceOnly: never in a backup, never on another device.
struct SessionVault {
    static let service = "com.screentinker.manager.session"
    private static let pendingAccount = "pending-share"

    let accessGroup: String?

    init(accessGroup: String? = SessionVault.groupFromInfoPlist()) { self.accessGroup = accessGroup }

    /// "$(AppIdentifierPrefix)com.screentinker.manager.shared" once signed; nil in an unsigned build,
    /// where the prefix is empty and the item simply stays in this target's own Keychain.
    static func groupFromInfoPlist() -> String? {
        guard let g = Bundle.main.object(forInfoDictionaryKey: "STKeychainGroup") as? String,
              !g.isEmpty, !g.hasPrefix("com."), !g.contains("$(") else { return nil }
        return g
    }

    // MARK: session per server

    func token(for origin: String) -> String? {
        read(account: "token:" + origin).flatMap { String(data: $0, encoding: .utf8) }
    }

    /// Nil or empty forgets it (signed out).
    func setToken(_ token: String?, for origin: String) {
        let account = "token:" + origin
        guard let t = token, !t.isEmpty, t.count <= 4096 else { delete(account: account); return }
        write(Data(t.utf8), account: account)
    }

    // MARK: the pending screen share

    func setPendingShare(_ p: PendingShare) {
        guard let data = try? JSONEncoder().encode(p) else { return }
        write(data, account: Self.pendingAccount)
    }

    /// Read once: the item is deleted whatever it holds. Nil when there is none or it is older than maxAge.
    func takePendingShare(maxAge: TimeInterval = PendingShare.maxAge, now: Date = Date()) -> PendingShare? {
        let data = read(account: Self.pendingAccount)
        delete(account: Self.pendingAccount)
        guard let d = data, let p = try? JSONDecoder().decode(PendingShare.self, from: d) else { return nil }
        return p.isFresh(maxAge: maxAge, now: now) ? p : nil
    }

    func clearPendingShare() { delete(account: Self.pendingAccount) }

    // MARK: Keychain

    private func base(_ account: String) -> [String: Any] {
        var q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.service,
            kSecAttrAccount as String: account,
        ]
        if let g = accessGroup { q[kSecAttrAccessGroup as String] = g }
        return q
    }

    private func read(account: String) -> Data? {
        var q = base(account)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess else { return nil }
        return out as? Data
    }

    private func write(_ data: Data, account: String) {
        let q = base(account)
        let attrs: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        if SecItemUpdate(q as CFDictionary, attrs as CFDictionary) == errSecItemNotFound {
            var add = q
            add.merge(attrs) { _, new in new }
            SecItemAdd(add as CFDictionary, nil)
        }
    }

    private func delete(account: String) {
        SecItemDelete(base(account) as CFDictionary)
    }
}

/// What the app hands the Broadcast Extension for one share. The person confirmed it in the app ("Share
/// your screen to <host>?"); the extension spends it once, within a few minutes, and only on that origin.
struct PendingShare: Codable, Equatable {
    enum Kind: String, Codable { case guest, signedIn }

    static let maxAge: TimeInterval = 180

    var kind: Kind
    var origin: String
    /// Guest: the meeting-room code and the name shown on the screen.
    var code: String?
    var name: String?
    /// Signed in: the session and the screens picked in the Simple view.
    var token: String?
    var deviceIds: [String]?
    var label: String?
    var createdAt: Date

    func isFresh(maxAge: TimeInterval = PendingShare.maxAge, now: Date = Date()) -> Bool {
        let age = now.timeIntervalSince(createdAt)
        return age >= -5 && age <= maxAge
    }

    /// The start the extension may act on: the origin is re-checked, and each kind has what it needs.
    var isUsable: Bool {
        guard ShareLink.normaliseOrigin(origin) == origin else { return false }
        switch kind {
        case .guest: return ShareLink.normaliseCode(code) != nil
        case .signedIn:
            guard let t = token, !t.isEmpty, let ids = deviceIds, !ids.isEmpty else { return false }
            return ids.allSatisfy(ShareProtocol.isID)
        }
    }
}
