import Foundation

/// Where the app and its two extensions meet: the App Group's defaults.
enum AppGroup {
    static let id = "group.com.screentinker.manager"
    /// Falls back to the target's own defaults when the group is not provisioned (unsigned CI builds).
    static var defaults: UserDefaults { UserDefaults(suiteName: id) ?? .standard }
}

/// The ScreenTinker servers this phone manages (origins like https://screentinker.com) and which one is
/// in use: android-admin ServerStore. Each server keeps its own sign-in, because the web view's storage
/// is per origin, so switching never signs anyone out of another server. In the App Group, so the Share
/// Extension uploads to the server the app is on.
struct ServerStore {
    static let hosted = "https://screentinker.com"
    private static let keyCurrent = "origin"
    private static let keyList = "servers"

    let defaults: UserDefaults

    init(defaults: UserDefaults = AppGroup.defaults) { self.defaults = defaults }

    /// The server in use, or nil on first run.
    var current: String? { defaults.string(forKey: Self.keyCurrent) }

    /// Every saved server, in the order added; includes the current one.
    var list: [String] {
        var out = (defaults.stringArray(forKey: Self.keyList) ?? []).filter { !$0.isEmpty }
        if let c = current, !out.contains(c) { out.insert(c, at: 0) }
        return out
    }

    /// Save (if new) and switch to it.
    func set(_ origin: String) {
        var all = list
        if !all.contains(origin) { all.append(origin) }
        defaults.set(origin, forKey: Self.keyCurrent)
        defaults.set(all, forKey: Self.keyList)
    }

    /// Forget a server. If it was the one in use, the next saved one takes over (or none: first run).
    func remove(_ origin: String) {
        let all = list.filter { $0 != origin }
        defaults.set(all, forKey: Self.keyList)
        if current == origin {
            if let next = all.first { defaults.set(next, forKey: Self.keyCurrent) } else { defaults.removeObject(forKey: Self.keyCurrent) }
        }
    }

    /// What to call a server in the list: its host, and its port when one was given.
    static func label(_ origin: String) -> String {
        guard let c = URLComponents(string: origin), let host = c.host else { return origin }
        return host + (c.port.map { ":\($0)" } ?? "")
    }

    /// What the user typed, as an origin: scheme added (https unless they wrote http), path, query and a
    /// trailing slash dropped ("signage.example.com/app/" -> "https://signage.example.com"). Nil when it
    /// cannot be a web address.
    static func normalize(_ input: String) -> String? {
        var s = input.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { return nil }
        if !s.contains("://") { s = "https://" + s }
        guard let c = URLComponents(string: s), let scheme = c.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              let host = c.host, !host.isEmpty, !host.contains(" ") else { return nil }
        if let p = c.port, p <= 0 || p > 65535 { return nil }
        return "\(scheme)://\(host.lowercased())" + (c.port.map { ":\($0)" } ?? "")
    }

    /// Same server: scheme, host and port all match (default ports filled in).
    static func sameOrigin(_ origin: String, _ url: URL) -> Bool {
        guard let o = URLComponents(string: origin), let oScheme = o.scheme?.lowercased(), let oHost = o.host,
              let uScheme = url.scheme?.lowercased(), let uHost = url.host else { return false }
        let def: (String) -> Int = { $0 == "http" ? 80 : 443 }
        return oScheme == uScheme && oHost.caseInsensitiveCompare(uHost) == .orderedSame
            && (o.port ?? def(oScheme)) == (url.port ?? def(uScheme))
    }

    /// The same test for a frame's security origin (WKSecurityOrigin gives protocol, host and port 0 = default).
    static func sameOrigin(_ origin: String, scheme: String, host: String, port: Int) -> Bool {
        var c = URLComponents()
        c.scheme = scheme
        c.host = host
        if port > 0 { c.port = port }
        guard let url = c.url else { return false }
        return sameOrigin(origin, url)
    }
}
