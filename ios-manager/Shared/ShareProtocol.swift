import Foundation

/// Screen share, the SHARER's side of the signalling as the server's lib/screen-share.js speaks it
/// (docs/screen-share.md, "Protocol"): the Android app's ShareProtocol, the same messages the browser's
/// screen-share-client.js sends.
///
///   POST /api/share/join {code, name, audio:false, source:'app'}   (a guest; no account)
///   POST /api/screen-share/shares {device_ids}                      (signed in, from the Simple view)
///     -> { ws_path, screen_name?, legs: [{ session_id, ticket, ice_servers, screen_name }] }
///   WS <ws_path>: -> {type:auth, ticket}  <- ready / screen_joined / webrtc/offer / webrtc/candidate /
///                 screen_playing / ended / add_leg / leg_skipped / room
///                 -> webrtc/answer, webrtc/candidate, state, stop
///
/// The SCREEN offers (recvonly video + audio); this side answers with its screen on the video transceiver
/// and the audio one inactive. No WebRTC here, so the unit tests can hold it to the server's shapes.
enum ShareProtocol {
    struct IceServer: Equatable {
        let urls: [String]
        let username: String?
        let credential: String?
    }

    struct Leg: Equatable {
        let sessionId: String
        let ticket: String
        let screenName: String
        let iceServers: [IceServer]
    }

    struct Joined: Equatable {
        let wsPath: String
        let screenName: String
        let legs: [Leg]
    }

    enum Incoming: Equatable {
        case ready
        case screenJoined
        case playing
        case offer(String)
        case candidate(sdp: String, mid: String?, mline: Int)
        case ended(String)
        case addLeg(Leg)
        case legSkipped(screenName: String, reason: String)
        case room(count: Int, slots: Int, first: Bool)
        case other
    }

    static func isID(_ s: String) -> Bool {
        s.range(of: "^[A-Za-z0-9_-]{1,128}$", options: .regularExpression) != nil
    }

    private static func isWsPath(_ s: String) -> Bool {
        s.range(of: "^/api/[A-Za-z0-9/_-]{1,100}$", options: .regularExpression) != nil
    }

    private static func object(_ data: Data?) -> [String: Any]? {
        guard let d = data else { return nil }
        return (try? JSONSerialization.jsonObject(with: d)) as? [String: Any]
    }

    private static func string(_ o: [String: Any], _ k: String) -> String { (o[k] as? String) ?? "" }

    /// The server's ice_servers ([{urls, username?, credential?}]); only stun/turn URLs are kept.
    static func iceServers(_ raw: Any?) -> [IceServer] {
        guard let arr = raw as? [Any] else { return [] }
        var out: [IceServer] = []
        for item in arr {
            guard let o = item as? [String: Any] else { continue }
            var urls: [String] = []
            if let u = o["urls"] as? String { urls = [u] } else if let u = o["urls"] as? [Any] { urls = u.compactMap { $0 as? String } }
            urls = urls.filter { $0.range(of: "^(stun|stuns|turn|turns):", options: [.regularExpression, .caseInsensitive]) != nil }
            if urls.isEmpty { continue }
            let user = (o["username"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            let cred = (o["credential"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            out.append(IceServer(urls: urls, username: user, credential: cred))
        }
        return out
    }

    /// A leg from the server, or nil when it is not one (never trust a field that was not checked).
    static func leg(_ o: [String: Any]?) -> Leg? {
        guard let o = o else { return nil }
        let sid = string(o, "session_id"), ticket = string(o, "ticket")
        guard isID(sid), !ticket.isEmpty, ticket.count <= 128 else { return nil }
        return Leg(sessionId: sid, ticket: ticket, screenName: String(string(o, "screen_name").prefix(200)),
                   iceServers: iceServers(o["ice_servers"]))
    }

    /// The answer to a join / start: the legs to open. Nil when it is not a usable answer.
    static func joined(_ data: Data) -> Joined? {
        guard let o = object(data) else { return nil }
        let path = string(o, "ws_path").isEmpty ? "/api/screen-share/ws" : string(o, "ws_path")
        guard isWsPath(path) else { return nil }
        var legs = ((o["legs"] as? [Any]) ?? []).compactMap { leg($0 as? [String: Any]) }
        // A server from before multi share answers with one ticket and no legs.
        if legs.isEmpty, let one = leg(o) { legs = [one] }
        guard let first = legs.first else { return nil }
        let name = string(o, "screen_name").isEmpty ? first.screenName : string(o, "screen_name")
        return Joined(wsPath: path, screenName: String(name.prefix(200)), legs: legs)
    }

    /// Why a join was refused, from the server's body ("invalid_code", "busy", …) or the HTTP status.
    static func refusal(status: Int, body: Data?) -> String {
        if status == 429 { return "slow_down" }
        let r = object(body).map { string($0, "reason") } ?? ""
        return r.range(of: "^[a-z_]{1,40}$", options: .regularExpression) != nil ? r : "generic"
    }

    static func parseIncoming(_ text: String) -> Incoming {
        guard let m = object(Data(text.utf8)) else { return .other }
        switch string(m, "type") {
        case "ready": return .ready
        case "screen_joined": return .screenJoined
        case "screen_playing": return .playing
        case "webrtc/offer":
            let v = string(m, "value")
            return v.hasPrefix("v=0") ? .offer(v) : .other
        case "webrtc/candidate":
            let v = string(m, "value")
            guard v.range(of: "^(a=)?candidate:", options: .regularExpression) != nil else { return .other }
            let sdp = v.hasPrefix("a=") ? String(v.dropFirst(2)) : v
            let mid = m["mid"] as? String
            let mline = (m["mline"] as? NSNumber)?.intValue ?? 0
            return .candidate(sdp: sdp, mid: mid, mline: mline)
        case "ended":
            let r = string(m, "reason")
            return .ended(String((r.isEmpty ? "ended" : r).prefix(40)))
        case "add_leg":
            return leg(m["leg"] as? [String: Any]).map { .addLeg($0) } ?? .other
        case "leg_skipped":
            return .legSkipped(screenName: String(string(m, "screen_name").prefix(200)), reason: String(string(m, "reason").prefix(40)))
        case "room":
            return .room(count: (m["presenters"] as? [Any])?.count ?? 0,
                         slots: (m["slots"] as? NSNumber)?.intValue ?? 1,
                         first: (m["first"] as? Bool) ?? false)
        default:
            return .other
        }
    }

    // MARK: outgoing

    private static func json(_ o: [String: Any]) -> String {
        guard let d = try? JSONSerialization.data(withJSONObject: o), let s = String(data: d, encoding: .utf8) else { return "{}" }
        return s
    }

    static func auth(ticket: String) -> String { json(["type": "auth", "ticket": ticket]) }
    static func answer(sdp: String) -> String { json(["type": "webrtc/answer", "value": sdp]) }
    static func candidate(sdp: String, mid: String?, mline: Int) -> String {
        json(["type": "webrtc/candidate", "value": sdp, "mid": mid.map { $0 as Any } ?? NSNull(), "mline": mline])
    }
    static func state(_ value: String) -> String { json(["type": "state", "value": value]) }
    static func stop() -> String { json(["type": "stop"]) }

    /// The guest join body. audio:false: the app shares the picture only.
    static func joinBody(code: String, name: String) -> Data {
        Data(json(["code": code, "name": String(name.prefix(40)), "audio": false, "source": "app"]).utf8)
    }

    /// The signed-in start body (POST /api/screen-share/shares).
    static func sharesBody(deviceIds: [String]) -> Data {
        Data(json(["device_ids": Array(deviceIds.filter(isID).prefix(50)), "audio": false]).utf8)
    }

    /// http(s)://host[:port] + ws_path -> ws(s)://host[:port]/ws_path.
    static func wsURL(origin: String, wsPath: String) -> URL? {
        let lower = origin.lowercased()
        let ws: String
        if lower.hasPrefix("https://") { ws = "wss://" + origin.dropFirst(8) }
        else if lower.hasPrefix("http://") { ws = "ws://" + origin.dropFirst(7) }
        else { return nil }
        return URL(string: ws + wsPath)
    }

    // MARK: capture size

    static let maxEdge = 1280
    static let fps = 15

    /// Keep the shape, long side at most maxEdge, both even (encoders want that).
    static func scaled(width w: Int, height h: Int) -> (Int, Int) {
        if w <= 0 || h <= 0 { return (maxEdge, 720) }
        let k = min(1.0, Double(maxEdge) / Double(max(w, h)))
        let sw = Int(Double(w) * k) & ~1
        let sh = Int(Double(h) * k) & ~1
        return (max(2, sw), max(2, sh))
    }
}
