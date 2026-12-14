import Foundation

/// Guest screen share: what a meeting-room link or a typed address + code means, and whether it is safe
/// to act on. The Android app's ShareLink, held to the same tests (ManagerTests/ShareLinkTests).
///
/// A guest share needs no account and no saved server: the SERVER comes from the link itself. That is
/// why this is strict: a link from anywhere could otherwise send the phone's screen anywhere. Only
/// http/https, a real host, no user:password@ trick, and only a code in the server's own alphabet.
///
/// International hosts come out as punycode (URLComponents.encodedHost, the xn-- form), as on Android,
/// so a look-alike domain (a Cyrillic "е" in screentinker.com) is shown as xn--… and never passes as the
/// real one. Anything Foundation will not turn into a plain ASCII host is refused.
///
/// Links it understands (docs/screen-share.md):
///   screentinker://share?server=<origin>&code=<code>     the /share page's "use the app" link
///   https://<host>[:port]/share?code=<code>              the QR on the screen (http on a LAN too)
///   https://<host>[:port]/share#<code>                   the QR of a server from before 3.0's ?code=
enum ShareLink {
    /// Crockford base32 without I, L, O, U: the server's lib/screen-share.js CODE_ALPHABET.
    static let alphabet = Set("0123456789ABCDEFGHJKMNPQRSTVWXYZ")
    static let codeLength = 8
    static let scheme = "screentinker"

    struct Target: Equatable {
        let origin: String
        let host: String
        let code: String?
        /// "ABCD-1234", as the screen shows it.
        var displayCode: String? {
            guard let c = code, c.count == ShareLink.codeLength else { return nil }
            return String(c.prefix(4)) + "-" + String(c.suffix(4))
        }
        func with(code: String?) -> Target { Target(origin: origin, host: host, code: code) }
    }

    /// What a person typed (or a link carried) -> the canonical code, or nil. Case, spaces and dashes
    /// forgiven; Crockford look-alikes mapped (O->0, I/L->1), exactly like the server's normaliseCode.
    static func normaliseCode(_ raw: String?) -> String? {
        guard let raw = raw else { return nil }
        var s = raw.uppercased().filter { !$0.isWhitespace && $0 != "-" }
        s = String(s.map { $0 == "O" ? "0" : ($0 == "I" || $0 == "L") ? "1" : $0 })
        guard s.count == codeLength, s.allSatisfy({ alphabet.contains($0) }) else { return nil }
        return s
    }

    /// An address -> its origin ("https://signage.example.com:8443"), or nil when it is not a plain http(s)
    /// address with a host. `typed`: what a person entered by hand may leave out the scheme (https is
    /// assumed); a LINK must say http or https itself.
    static func normaliseOrigin(_ raw: String?, typed: Bool = false) -> String? {
        guard var s = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty, s.count <= 2048 else { return nil }
        if s.unicodeScalars.contains(where: { CharacterSet.whitespacesAndNewlines.contains($0) || $0.value < 0x20 }) { return nil }
        if typed && !s.contains("://") { s = "https://" + s }
        guard let c = URLComponents(string: s), let scheme = c.scheme?.lowercased(),
              scheme == "http" || scheme == "https" else { return nil }
        if c.user != nil || c.password != nil { return nil }            // https://screentinker.com@evil.example
        guard let rawHost = encodedHost(c), let host = asciiHost(rawHost) else { return nil }
        let defaultPort = scheme == "http" ? 80 : 443
        if let p = c.port {
            if p <= 0 || p > 65535 { return nil }
            return "\(scheme)://\(host)" + (p == defaultPort ? "" : ":\(p)")
        }
        return "\(scheme)://\(host)"
    }

    /// The host as the person should see it (ASCII), with any port.
    static func displayHost(_ origin: String) -> String {
        guard let r = origin.range(of: "://") else { return origin }
        return String(origin[r.upperBound...])
    }

    /// A link (from the QR, the /share page's button, or a typed URL) -> a Target, or nil when it is not a
    /// share link this app should act on. A link with a valid server but no (or a bad) code gives a Target
    /// with code nil: the app asks for the code, still showing the server.
    static func parse(_ link: String?) -> Target? {
        guard let raw = link?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty, raw.count <= 4096,
              let c = URLComponents(string: raw), let scheme = c.scheme?.lowercased() else { return nil }
        switch scheme {
        case Self.scheme:
            // screentinker://share?server=…&code=…
            guard c.percentEncodedHost?.lowercased() == "share", c.path.isEmpty || c.path == "/" else { return nil }
            guard let origin = normaliseOrigin(query(c)["server"]) else { return nil }
            return Target(origin: origin, host: displayHost(origin), code: normaliseCode(query(c)["code"]))
        case "http", "https":
            var path = c.path
            while path.hasSuffix("/") { path.removeLast() }
            guard path.lowercased() == "/share" else { return nil }
            if c.user != nil || c.password != nil { return nil }
            guard let host = encodedHost(c) else { return nil }
            var o = "\(scheme)://\(host)"
            if let p = c.port { o += ":\(p)" }
            guard let origin = normaliseOrigin(o) else { return nil }
            let code = normaliseCode(query(c)["code"]) ?? normaliseCode(c.fragment)
            return Target(origin: origin, host: displayHost(origin), code: code)
        default:
            return nil
        }
    }

    /// By hand: an address (scheme optional) and a code. Nil when either is not usable.
    static func manual(address: String?, code: String?) -> Target? {
        guard let origin = normaliseOrigin(address, typed: true), let c = normaliseCode(code) else { return nil }
        return Target(origin: origin, host: displayHost(origin), code: c)
    }

    // MARK: -

    /// The host as ASCII: punycode for an international name (Apple's encodedHost, iOS 16+). Elsewhere
    /// (the Linux checks of this file) the percent-encoded host, which asciiHost then refuses if it is
    /// not plain ASCII.
    private static func encodedHost(_ c: URLComponents) -> String? {
        #if canImport(Darwin)
        return c.encodedHost
        #else
        return c.percentEncodedHost
        #endif
    }

    private static func asciiHost(_ encoded: String) -> String? {
        // Percent-encoded bytes in a host are refused outright: whatever they decode to, it is not a
        // plain ASCII name.
        if encoded.contains("%") { return nil }
        var h = encoded.trimmingCharacters(in: .whitespaces)
        while h.hasSuffix(".") { h.removeLast() }
        if h.isEmpty { return nil }
        // Foundation may hand an IPv6 literal back with or without its brackets.
        if h.contains(":") && !h.hasPrefix("[") { h = "[" + h + "]" }
        if h.hasPrefix("[") && h.hasSuffix("]") {                            // IPv6 literal
            let inner = h.dropFirst().dropLast()
            guard !inner.isEmpty, inner.allSatisfy({ $0.isHexDigit || $0 == ":" || $0 == "." }) else { return nil }
            return h.lowercased()
        }
        guard h.count <= 253, h.unicodeScalars.allSatisfy({ $0.isASCII }) else { return nil }
        guard h.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "-" || $0 == "." }) else { return nil }
        return h.lowercased()
    }

    /// First value of each query name, decoded ('+' as a space, like the server's URLSearchParams).
    private static func query(_ c: URLComponents) -> [String: String] {
        var out: [String: String] = [:]
        for part in (c.percentEncodedQuery ?? "").split(separator: "&", omittingEmptySubsequences: true) {
            let kv = part.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            let k = decode(String(kv[0]))
            let v = kv.count > 1 ? decode(String(kv[1])) : ""
            if !k.isEmpty, out[k] == nil { out[k] = v }
        }
        return out
    }

    private static func decode(_ s: String) -> String {
        let plus = s.replacingOccurrences(of: "+", with: " ")
        return plus.removingPercentEncoding ?? plus
    }
}
