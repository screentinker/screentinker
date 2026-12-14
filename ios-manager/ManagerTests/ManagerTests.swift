import XCTest
@testable import Manager

/// The no-account share starts from a link anyone could send: android-admin ShareLinkTest, the same
/// cases. Only http/https, a real host in ASCII, no user:password@ trick, only the server's code alphabet.
final class ShareLinkTests: XCTestCase {
    func testTheScreensQRGivesServerAndCode() throws {
        let t = try XCTUnwrap(ShareLink.parse("https://signage.example.com/share?code=K7QM3XHP"))
        XCTAssertEqual(t.origin, "https://signage.example.com")
        XCTAssertEqual(t.host, "signage.example.com")
        XCTAssertEqual(t.code, "K7QM3XHP")
        XCTAssertEqual(t.displayCode, "K7QM-3XHP")
    }

    func testLanServerOverHttpWithPortAndTheOlderFragmentForm() throws {
        let t = try XCTUnwrap(ShareLink.parse("http://192.168.1.10:3001/share#k7qm-3xhp"))
        XCTAssertEqual(t.origin, "http://192.168.1.10:3001")
        XCTAssertEqual(t.host, "192.168.1.10:3001")
        XCTAssertEqual(t.code, "K7QM3XHP")
        XCTAssertEqual(ShareLink.parse("https://x.example:443/share/?code=K7QM3XHP")?.origin, "https://x.example")
    }

    func testTheSharePagesAppLink() throws {
        let t = try XCTUnwrap(ShareLink.parse("screentinker://share?server=https%3A%2F%2Fsignage.example.com&code=K7QM3XHP"))
        XCTAssertEqual(t.origin, "https://signage.example.com")
        XCTAssertEqual(t.code, "K7QM3XHP")
        // A server with a path keeps only its origin.
        XCTAssertEqual(ShareLink.parse("screentinker://share?server=https://a.example/evil/path&code=K7QM3XHP")?.origin, "https://a.example")
    }

    func testALinkWithoutAUsableCodeStillNamesTheServer() throws {
        XCTAssertNil(try XCTUnwrap(ShareLink.parse("https://signage.example.com/share")).code)
        XCTAssertNil(try XCTUnwrap(ShareLink.parse("https://signage.example.com/share?code=TOOSHORT1")).code)
    }

    func testNoOtherSchemePathOrTrickIsAccepted() {
        for bad in [
            "javascript:alert(1)", "file:///sdcard/share?code=K7QM3XHP", "content://x/share?code=K7QM3XHP",
            "ftp://a.example/share?code=K7QM3XHP", "https://a.example/other?code=K7QM3XHP", "https://a.example/share/more?code=K7QM3XHP",
            "https://user:pw@a.example/share?code=K7QM3XHP", "https://screentinker.com@evil.example/share?code=K7QM3XHP",
            "screentinker://other?server=https://a.example&code=K7QM3XHP",
            "screentinker://share?server=javascript:alert(1)&code=K7QM3XHP",
            "screentinker://share?server=file:///etc&code=K7QM3XHP",
            "screentinker://share?server=https://user@a.example&code=K7QM3XHP",
            "screentinker://share?code=K7QM3XHP", "", "   ", "https:///share?code=K7QM3XHP",
        ] {
            XCTAssertNil(ShareLink.parse(bad), "must refuse: \(bad)")
        }
    }

    /// android-admin: "an international host is shown in ASCII (punycode), so a look-alike cannot pass as
    /// the real one". Here too: the host is the xn-- form, or (if Foundation will not parse the name at
    /// all) the link is refused. Either way it is never shown as screentinker.com.
    func testAnInternationalHostIsShownInAsciiSoALookAlikeCannotPass() {
        let link = "screentinker://share?server=https%3A%2F%2Fscr%D0%B5entinker.com&code=K7QM3XHP"   // Cyrillic e
        if let t = ShareLink.parse(link) {
            XCTAssertTrue(t.host.hasPrefix("xn--"), t.host)
            XCTAssertNotEqual(t.host, "screentinker.com")
        }
        if let o = ShareLink.normaliseOrigin("https://scrеentinker.com") {
            XCTAssertTrue(o.hasPrefix("https://xn--"), o)
        }
        // A real punycode name (münchen.de) stays as it is.
        XCTAssertEqual(ShareLink.normaliseOrigin("https://xn--mnchen-3ya.de"), "https://xn--mnchen-3ya.de")
    }

    func testCodesAreReadLikeTheServerReadsThem() {
        XCTAssertEqual(ShareLink.normaliseCode(" k7qm-3xhp "), "K7QM3XHP")
        XCTAssertEqual(ShareLink.normaliseCode("OIL0O000"), "01100000")      // O->0, I/L->1
        XCTAssertNil(ShareLink.normaliseCode("K7QM3XH"))
        XCTAssertNil(ShareLink.normaliseCode("K7QM3XHU"))                    // U is not in the alphabet
        XCTAssertNil(ShareLink.normaliseCode("K7QM3XH!"))
        XCTAssertNil(ShareLink.normaliseCode(nil))
    }

    func testTypedAddresses() {
        XCTAssertEqual(ShareLink.normaliseOrigin("signage.example.com/app/", typed: true), "https://signage.example.com")
        XCTAssertEqual(ShareLink.normaliseOrigin("http://10.0.0.5:3001", typed: true), "http://10.0.0.5:3001")
        XCTAssertNil(ShareLink.normaliseOrigin("signage.example.com", typed: false))   // a link must say http(s)
        XCTAssertNil(ShareLink.normaliseOrigin("not a host", typed: true))
        XCTAssertNil(ShareLink.normaliseOrigin("https://a.example:99999", typed: true))
        XCTAssertNotNil(ShareLink.manual(address: "signage.example.com", code: "k7qm-3xhp"))
        XCTAssertNil(ShareLink.manual(address: "signage.example.com", code: "nope"))
    }
}

/// The sharer's side of the signalling: android-admin ShareProtocolTest.
final class ShareProtocolTests: XCTestCase {
    private func data(_ s: String) -> Data { Data(s.utf8) }
    private func object(_ s: String) -> [String: Any] {
        (try? JSONSerialization.jsonObject(with: Data(s.utf8))) as? [String: Any] ?? [:]
    }

    func testAGuestJoinAnswerGivesEveryLeg() throws {
        let j = try XCTUnwrap(ShareProtocol.joined(data("""
        {"session_id":"s1","ticket":"t1","ws_path":"/api/screen-share/ws","screen_name":"Boardroom","share_id":"s1",
         "legs":[{"session_id":"s1","ticket":"t1","screen_name":"Boardroom","ice_servers":[{"urls":"stun:stun.example:3478"},{"urls":["http://nope"]}]},
                 {"session_id":"s2","ticket":"t2","screen_name":"","ice_servers":[]}]}
        """)))
        XCTAssertEqual(j.wsPath, "/api/screen-share/ws")
        XCTAssertEqual(j.screenName, "Boardroom")
        XCTAssertEqual(j.legs.map(\.sessionId), ["s1", "s2"])
        XCTAssertEqual(j.legs[0].iceServers, [ShareProtocol.IceServer(urls: ["stun:stun.example:3478"], username: nil, credential: nil)])
    }

    func testAnOlderOneTicketAnswerIsOneLegAndJunkIsRefused() {
        XCTAssertEqual(ShareProtocol.joined(data(#"{"session_id":"s1","ticket":"t1","ws_path":"/api/screen-share/ws"}"#))?.legs.count, 1)
        XCTAssertNil(ShareProtocol.joined(data(#"{"ws_path":"/api/screen-share/ws"}"#)))
        XCTAssertNil(ShareProtocol.joined(data(#"{"session_id":"s1","ticket":"t1","ws_path":"wss://evil.example/x"}"#)))
        XCTAssertNil(ShareProtocol.joined(data("not json")))
    }

    func testRefusals() {
        XCTAssertEqual(ShareProtocol.refusal(status: 404, body: data(#"{"reason":"invalid_code"}"#)), "invalid_code")
        XCTAssertEqual(ShareProtocol.refusal(status: 409, body: data(#"{"reason":"busy"}"#)), "busy")
        XCTAssertEqual(ShareProtocol.refusal(status: 429, body: nil), "slow_down")
        XCTAssertEqual(ShareProtocol.refusal(status: 500, body: data("<html>")), "generic")
        XCTAssertEqual(ShareProtocol.refusal(status: 409, body: data(#"{"reason":"<script>"}"#)), "generic")
    }

    func testIncomingMessages() {
        XCTAssertEqual(ShareProtocol.parseIncoming(#"{"type":"ready"}"#), .ready)
        XCTAssertEqual(ShareProtocol.parseIncoming(#"{"type":"webrtc/offer","value":"v=0\r\n"}"#), .offer("v=0\r\n"))
        XCTAssertEqual(ShareProtocol.parseIncoming(#"{"type":"webrtc/offer","value":"nope"}"#), .other)
        XCTAssertEqual(ShareProtocol.parseIncoming(#"{"type":"webrtc/candidate","value":"a=candidate:1 1 udp 1 1.2.3.4 5 typ host","mid":"0","mline":0}"#),
                       .candidate(sdp: "candidate:1 1 udp 1 1.2.3.4 5 typ host", mid: "0", mline: 0))
        XCTAssertEqual(ShareProtocol.parseIncoming(#"{"type":"webrtc/candidate","value":"bogus"}"#), .other)
        XCTAssertEqual(ShareProtocol.parseIncoming(#"{"type":"ended","reason":"removed"}"#), .ended("removed"))
        guard case .addLeg(let leg) = ShareProtocol.parseIncoming(#"{"type":"add_leg","share_id":"s1","leg":{"session_id":"s9","ticket":"t9","screen_name":"Mirror"}}"#) else {
            return XCTFail("add_leg")
        }
        XCTAssertEqual(leg.sessionId, "s9")
        XCTAssertEqual(ShareProtocol.parseIncoming(#"{"type":"add_leg","leg":{"session_id":"bad id!","ticket":"t"}}"#), .other)
        XCTAssertEqual(ShareProtocol.parseIncoming(#"{"type":"leg_skipped","screen_name":"Lobby","reason":"single_presenter"}"#),
                       .legSkipped(screenName: "Lobby", reason: "single_presenter"))
    }

    func testOutgoingMessagesAreTheBrowsers() {
        XCTAssertEqual(object(ShareProtocol.auth(ticket: "tk"))["type"] as? String, "auth")
        XCTAssertEqual(object(ShareProtocol.auth(ticket: "tk"))["ticket"] as? String, "tk")
        let join = (try? JSONSerialization.jsonObject(with: ShareProtocol.joinBody(code: "K7QM3XHP", name: "Pia"))) as? [String: Any]
        XCTAssertEqual(join?["code"] as? String, "K7QM3XHP")
        XCTAssertEqual(join?["audio"] as? Bool, false)
        XCTAssertEqual(join?["source"] as? String, "app")
        let shares = (try? JSONSerialization.jsonObject(with: ShareProtocol.sharesBody(deviceIds: ["dev-1", "bad id!"]))) as? [String: Any]
        XCTAssertEqual((shares?["device_ids"] as? [String]) ?? [], ["dev-1"])
        XCTAssertTrue(object(ShareProtocol.candidate(sdp: "candidate:x", mid: nil, mline: 0))["mid"] is NSNull)
        XCTAssertEqual(ShareProtocol.wsURL(origin: "https://a.example", wsPath: "/api/screen-share/ws")?.absoluteString, "wss://a.example/api/screen-share/ws")
        XCTAssertEqual(ShareProtocol.wsURL(origin: "http://10.0.0.5:3001", wsPath: "/api/screen-share/ws")?.absoluteString, "ws://10.0.0.5:3001/api/screen-share/ws")
    }

    func testCaptureSizeKeepsTheShapeLongSideAtMost1280Even() {
        XCTAssertTrue(ShareProtocol.scaled(width: 1080, height: 2400) == (576, 1280))
        XCTAssertTrue(ShareProtocol.scaled(width: 2400, height: 1080) == (1280, 576))
        XCTAssertTrue(ShareProtocol.scaled(width: 800, height: 600) == (800, 600))
        XCTAssertTrue(ShareProtocol.scaled(width: 1179, height: 2556) == (590, 1280))
    }
}

/// "Your servers" (android-admin ServerStore).
final class ServerStoreTests: XCTestCase {
    private var defaults: UserDefaults!

    override func setUp() {
        defaults = UserDefaults(suiteName: "ManagerTests.\(UUID().uuidString)")
    }

    func testTypedAddressesBecomeAnOrigin() {
        XCTAssertEqual(ServerStore.normalize("signage.example.com/app/"), "https://signage.example.com")
        XCTAssertEqual(ServerStore.normalize("  HTTP://Signs.Example.com:3001/app#/x "), "http://signs.example.com:3001")
        XCTAssertNil(ServerStore.normalize(""))
        XCTAssertNil(ServerStore.normalize("ftp://a.example"))
        XCTAssertNil(ServerStore.normalize("https://"))
    }

    func testSameOrigin() {
        XCTAssertTrue(ServerStore.sameOrigin("https://a.example", URL(string: "https://A.example:443/app#/")!))
        XCTAssertFalse(ServerStore.sameOrigin("https://a.example", URL(string: "http://a.example/app")!))
        XCTAssertFalse(ServerStore.sameOrigin("https://a.example", URL(string: "https://a.example:8443/app")!))
        XCTAssertFalse(ServerStore.sameOrigin("https://a.example", URL(string: "https://a.example.evil/app")!))
        XCTAssertTrue(ServerStore.sameOrigin("http://10.0.0.5:3001", scheme: "http", host: "10.0.0.5", port: 3001))
        XCTAssertTrue(ServerStore.sameOrigin("https://a.example", scheme: "https", host: "a.example", port: 0))
    }

    func testSaveSwitchRemove() {
        let s = ServerStore(defaults: defaults)
        XCTAssertNil(s.current)
        s.set("https://a.example")
        s.set("https://b.example")
        XCTAssertEqual(s.current, "https://b.example")
        XCTAssertEqual(s.list, ["https://a.example", "https://b.example"])
        s.remove("https://b.example")
        XCTAssertEqual(s.current, "https://a.example", "the next saved server takes over")
        s.remove("https://a.example")
        XCTAssertNil(s.current, "none left: first run")
        XCTAssertEqual(ServerStore.label("http://10.0.0.5:3001"), "10.0.0.5:3001")
    }

    func testServerCheckVerdicts() {
        XCTAssertNil(ServerCheck.verdict(Data(#"{"status":"ok","version":"3.3.2"}"#.utf8), origin: "https://a.example"))
        XCTAssertNotNil(ServerCheck.verdict(Data(#"{"status":"ok","version":"2.9.0"}"#.utf8), origin: "https://a.example"))
        XCTAssertNotNil(ServerCheck.verdict(Data(#"{"hello":"world"}"#.utf8), origin: "https://a.example"))
        XCTAssertNotNil(ServerCheck.verdict(Data("<html>".utf8), origin: "https://a.example"))
    }
}

/// Single sign-on hand-off (server routes/auth.js /sso/app-exchange).
final class SsoTests: XCTestCase {
    func testChallengeIsRfc7636() {
        XCTAssertEqual(Pkce.challenge(for: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    }

    func testVerifierFitsTheServer() {
        let v = Pkce.verifier()
        XCTAssertEqual(v.count, 43)
        XCTAssertNotNil(v.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression))
        XCTAssertNotEqual(v, Pkce.verifier())
        // The server's APP_CHALLENGE_RE.
        XCTAssertNotNil(Pkce.challenge(for: v).range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression))
    }

    func testStartURLAndPaths() {
        XCTAssertEqual(Pkce.startURL(origin: "https://a.example", path: "/api/auth/oidc/google/start", challenge: "c")?.absoluteString,
                       "https://a.example/api/auth/oidc/google/start?app_challenge=c")
        XCTAssertEqual(Pkce.startURL(origin: "https://a.example", path: "/api/auth/saml/okta/start?next=x", challenge: "c")?.absoluteString,
                       "https://a.example/api/auth/saml/okta/start?next=x&app_challenge=c")
        XCTAssertNil(Pkce.startURL(origin: "https://a.example", path: "/elsewhere", challenge: "c"))
        XCTAssertNil(Pkce.startURL(origin: "https://a.example", path: "/api/auth/x?u=https://evil.example", challenge: "c"))
        XCTAssertTrue(Pkce.isStartPath("/api/auth/oidc/google/start"))
        XCTAssertFalse(Pkce.isStartPath("/api/auth/oidc/google/callback"))
    }

    func testReturns() {
        XCTAssertEqual(Pkce.parseReturn(URL(string: "screentinker-manager://sso?code=abc")!), .code("abc"))
        XCTAssertEqual(Pkce.parseReturn(URL(string: "screentinker-manager://sso?error=denied")!), .error("denied"))
        XCTAssertEqual(Pkce.parseReturn(URL(string: "screentinker-manager://other?code=abc")!), .invalid)
        XCTAssertEqual(Pkce.parseReturn(URL(string: "https://sso?code=abc")!), .invalid)
    }
}

/// window.STManager messages are checked like android-admin ManagerBridge.
final class BridgeTests: XCTestCase {
    private func call(_ fn: String, _ args: [String]? = nil) -> Bridge.Call? {
        var body: [String: Any] = ["fn": fn]
        if let a = args { body["args"] = a }
        return Bridge.Call(body)
    }

    func testCalls() {
        XCTAssertEqual(call("changeServer"), .changeServer)
        XCTAssertEqual(call("openInBrowser", ["https://a.example/app#/x"]), .openInBrowser(URL(string: "https://a.example/app#/x")!))
        XCTAssertNil(call("openInBrowser", ["javascript:alert(1)"]))
        XCTAssertEqual(call("startSso", ["/api/auth/oidc/g/start"]), .startSso("/api/auth/oidc/g/start"))
        XCTAssertNil(call("startSso", ["https://evil.example/"]))
        XCTAssertNil(call("shareText", [String(repeating: "x", count: 2001)]))
        XCTAssertEqual(call("shareScreenTo", [#"["dev-1","bad id!"]"#, "Lobby", "tok"]),
                       .shareScreenTo(ids: ["dev-1"], label: "Lobby", token: "tok"))
        XCTAssertNil(call("shareScreenTo", [#"["bad id!"]"#, "Lobby", "tok"]))
        XCTAssertNil(call("shareScreenTo", [#"["dev-1"]"#, "Lobby", ""]))
        XCTAssertNil(call("readEverything"))
        XCTAssertNil(Bridge.Call("not a dictionary"))
    }

    func testScriptAndQuoting() {
        XCTAssertEqual(Bridge.jsString("a'b\"c"), #""a'b\"c""#)
        let js = Bridge.script(version: "1.2.3")
        XCTAssertTrue(js.contains("window.webkit.messageHandlers.stmanager"))
        XCTAssertTrue(js.contains(#"return "1.2.3";"#))
        XCTAssertTrue(js.contains("shareCapabilities"))
    }

    /// The dashboard recognises the app by this user-agent token (frontend/js/utils.js inManagerApp).
    func testUserAgentToken() {
        let ua = "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 ScreenTinkerManager/" + Bridge.appVersion
        XCTAssertNotNil(ua.range(of: #"\bScreenTinkerManager/"#, options: .regularExpression))
    }
}

/// What the app hands its extensions.
final class HandOffTests: XCTestCase {
    func testPendingShareRules() {
        let now = Date()
        let guest = PendingShare(kind: .guest, origin: "https://a.example", code: "K7QM3XHP", name: "Pia", token: nil,
                                 deviceIds: nil, label: nil, createdAt: now)
        XCTAssertTrue(guest.isUsable)
        XCTAssertTrue(guest.isFresh(now: now.addingTimeInterval(60)))
        XCTAssertFalse(guest.isFresh(now: now.addingTimeInterval(PendingShare.maxAge + 1)))
        var bad = guest
        bad.origin = "https://a.example/path"
        XCTAssertFalse(bad.isUsable, "an origin, exactly")
        bad = guest
        bad.code = "nope"
        XCTAssertFalse(bad.isUsable)
        let signed = PendingShare(kind: .signedIn, origin: "https://a.example", code: nil, name: nil, token: "tok",
                                  deviceIds: ["dev-1"], label: "Lobby", createdAt: now)
        XCTAssertTrue(signed.isUsable)
        var noToken = signed
        noToken.token = ""
        XCTAssertFalse(noToken.isUsable)
    }

    func testPendingUploadIsForOneServerAndReadOnce() {
        let d = UserDefaults(suiteName: "ManagerTests.\(UUID().uuidString)")!
        PendingUpload(origin: "https://a.example", ids: ["c1", "bad id!", "c2"], createdAt: Date()).save(d)
        XCTAssertNil(PendingUpload.take(for: "https://b.example", d), "another server's upload is not opened here")
        let p = PendingUpload.take(for: "https://a.example", d)
        XCTAssertEqual(p?.ids, ["c1", "c2"])
        XCTAssertEqual(p?.route, "#/simple/upload?ids=c1,c2")
        XCTAssertNil(PendingUpload.take(for: "https://a.example", d), "read once")
        PendingUpload(origin: "https://a.example", ids: ["c1"], createdAt: Date().addingTimeInterval(-PendingUpload.maxAge - 1)).save(d)
        XCTAssertNil(PendingUpload.take(for: "https://a.example", d), "stale")
    }

    func testShareStatusAndStopFlag() {
        let d = UserDefaults(suiteName: "ManagerTests.\(UUID().uuidString)")!
        XCTAssertFalse(ShareStatus.takeStopRequest(d))
        ShareStatus.requestStop(d)
        XCTAssertTrue(ShareStatus.takeStopRequest(d))
        XCTAssertFalse(ShareStatus.takeStopRequest(d), "consumed")
        ShareStatus(state: "live", host: "a.example", screenName: "Lobby", live: 1, total: 2, ended: nil,
                    noticeScreen: nil, noticeReason: nil, updatedAt: Date()).write(d)
        XCTAssertEqual(ShareStatus.read(d)?.total, 2)
        ShareStatus.clear(d)
        XCTAssertNil(ShareStatus.read(d))
    }

    func testUploadBodyAndAnswers() throws {
        let dir = FileManager.default.temporaryDirectory
        let photo = dir.appendingPathComponent("p-\(UUID().uuidString).jpg")
        try Data("JPEG-BYTES".utf8).write(to: photo)
        let out = dir.appendingPathComponent("b-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: photo); try? FileManager.default.removeItem(at: out) }
        try Uploads.writeBody([Uploads.File(url: photo, name: "Beach \"1\".jpg", mimeType: "image/jpeg")], boundary: "BND", to: out)
        let body = try Data(contentsOf: out)
        let text = String(decoding: body, as: UTF8.self)
        XCTAssertTrue(text.hasPrefix("--BND\r\nContent-Disposition: form-data; name=\"files\"; filename=\"Beach 1.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n"))
        XCTAssertTrue(text.contains("\r\n\r\nJPEG-BYTES\r\n--BND--\r\n"))
        XCTAssertTrue(text.hasSuffix("\r\n--BND--\r\n"))

        XCTAssertEqual(Uploads.contentIds(Data(#"[{"id":"c1"},{"id":"c2"}]"#.utf8)), ["c1", "c2"])
        XCTAssertEqual(Uploads.contentIds(Data(#"{"id":"c3"}"#.utf8)), ["c3"])
        XCTAssertEqual(Uploads.hiddenPages(Data(#"{"hidden_pages":["content","schedules"]}"#.utf8)), ["content", "schedules"])
        XCTAssertEqual(Uploads.hiddenPages(Data("{}".utf8)), [])
    }

    func testOnlyTheDeleteAccountRouteIsAllowed() {
        XCTAssertEqual(AppModel.allowedRoute(AppModel.deleteAccountRoute), "#/delete-account")
        XCTAssertEqual(AppModel.allowedRoute("#/admin"), "#/")
    }
}
