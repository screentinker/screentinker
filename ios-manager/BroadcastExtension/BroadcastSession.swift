import CoreMedia
import Foundation
import ReplayKit
import WebRTC

/// One screen broadcast sent peer to peer to every leg the server hands back (the display and its
/// mirrors, and any mirror that joins during the share via add_leg): android-admin ScreenShareSession,
/// itself the browser's MultiShareSender. The server only relays the signalling; the video never
/// touches it.
///
/// How it starts: a guest spends a meeting-room code (POST /api/share/join, no account); signed in, it
/// starts a share to the screens picked in the Simple view (POST /api/screen-share/shares). Both only
/// after the person confirmed the host in the app AND pressed Start Broadcast.
///
/// Threading: every WebRTC create/close and every state change on `ctl`, never on a callback thread.
final class BroadcastSession {
    private let start: PendingShare
    private let onEnded: (String) -> Void
    private let ctl = DispatchQueue(label: "com.screentinker.share.ctl")
    private let http: URLSession

    private var factory: RTCPeerConnectionFactory?
    private var source: RTCVideoSource?
    private var capturer: RTCVideoCapturer?
    private var track: RTCVideoTrack?
    private var legs: [Leg] = []
    private var wsPath = "/api/screen-share/ws"
    private var screenName = ""
    private var ended = false
    private var adapted: (Int, Int)?
    private var lastFrame: CFTimeInterval = 0
    private let frameLock = NSLock()

    init(start: PendingShare, onEnded: @escaping (String) -> Void) {
        self.start = start
        self.onEnded = onEnded
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 15
        http = URLSession(configuration: cfg)
    }

    private var host: String { ShareLink.displayHost(start.origin) }

    func begin() {
        writeStatus("joining")
        ctl.async { self.join() }
    }

    func stop(reason: String) {
        ctl.async {
            for l in self.legs { l.sendStop() }
            self.finish(reason)
        }
    }

    /// Refresh the status timestamp (the app treats a status older than 10 s as gone).
    func touchStatus() {
        ctl.async {
            guard !self.ended, var s = ShareStatus.read(), s.active else { return }
            s.updatedAt = Date()
            s.write()
        }
    }

    // MARK: video

    /// A screen frame from ReplayKit. Throttled to ShareProtocol.fps; scaled by the source.
    func push(_ sb: CMSampleBuffer) {
        guard let pb = CMSampleBufferGetImageBuffer(sb) else { return }
        let now = CACurrentMediaTime()
        let w = CVPixelBufferGetWidth(pb), h = CVPixelBufferGetHeight(pb)
        let size = ShareProtocol.scaled(width: w, height: h)
        // source/capturer are set and cleared on ctl; this runs on ReplayKit's thread.
        frameLock.lock()
        let due = now - lastFrame >= 1.0 / Double(ShareProtocol.fps)
        if due { lastFrame = now }
        let source = self.source, capturer = self.capturer
        var adapt = false
        if due, source != nil, adapted == nil || adapted! != size { adapted = size; adapt = true }
        frameLock.unlock()
        guard due, let source = source, let capturer = capturer else { return }
        if adapt {
            // WebRTC's adapter fits portrait and landscape frames alike to this box.
            source.adaptOutputFormat(toWidth: Int32(max(size.0, size.1)), height: Int32(min(size.0, size.1)),
                                     fps: Int32(ShareProtocol.fps))
        }
        let ts = Int64(CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sb)) * 1_000_000_000)
        let frame = RTCVideoFrame(buffer: RTCCVPixelBuffer(pixelBuffer: pb), rotation: Self.rotation(sb), timeStampNs: ts)
        source.capturer(capturer, didCapture: frame)
    }

    /// The way the phone is held: ReplayKit tags each frame, WebRTC turns it for the screen.
    private static func rotation(_ sb: CMSampleBuffer) -> RTCVideoRotation {
        guard let n = CMGetAttachment(sb, key: RPVideoSampleOrientationKey as CFString, attachmentModeOut: nil) as? NSNumber,
              let o = CGImagePropertyOrientation(rawValue: n.uint32Value) else { return ._0 }
        switch o {
        case .left, .leftMirrored: return ._90
        case .right, .rightMirrored: return ._270
        case .down, .downMirrored: return ._180
        default: return ._0
        }
    }

    // MARK: signalling (on ctl)

    private func join() {
        let url: URL?
        var req: URLRequest
        switch start.kind {
        case .guest:
            url = URL(string: start.origin + "/api/share/join")
            guard let u = url else { finish("generic"); return }
            req = URLRequest(url: u)
            req.httpBody = ShareProtocol.joinBody(code: start.code ?? "", name: start.name ?? "")
        case .signedIn:
            url = URL(string: start.origin + "/api/screen-share/shares")
            guard let u = url else { finish("generic"); return }
            req = URLRequest(url: u)
            req.httpBody = ShareProtocol.sharesBody(deviceIds: start.deviceIds ?? [])
            req.setValue("Bearer \(start.token ?? "")", forHTTPHeaderField: "Authorization")
        }
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        http.dataTask(with: req) { data, res, error in
            self.ctl.async {
                if self.ended { return }
                guard error == nil, let http = res as? HTTPURLResponse else { self.finish("signalling_failed"); return }
                guard http.statusCode == 200 || http.statusCode == 201 else {
                    self.finish(ShareProtocol.refusal(status: http.statusCode, body: data)); return
                }
                guard let d = data, let joined = ShareProtocol.joined(d) else { self.finish("generic"); return }
                self.wsPath = joined.wsPath
                self.screenName = joined.screenName
                self.startMedia()
                for l in joined.legs { self.openLeg(l) }
                self.summary()
            }
        }.resume()
    }

    private func startMedia() {
        RTCInitializeSSL()
        let f = RTCPeerConnectionFactory(encoderFactory: RTCDefaultVideoEncoderFactory(),
                                         decoderFactory: RTCDefaultVideoDecoderFactory())
        factory = f
        let src = f.videoSource(forScreenCast: true)
        frameLock.lock()
        source = src
        capturer = RTCVideoCapturer(delegate: src)
        frameLock.unlock()
        // No audio track is ever created: the share is the picture only.
        track = f.videoTrack(with: src, trackId: "st-screen")
    }

    private func openLeg(_ l: ShareProtocol.Leg) {
        if ended || legs.contains(where: { $0.leg.sessionId == l.sessionId }) { return }
        let leg = Leg(l, session: self)
        legs.append(leg)
        leg.open()
    }

    fileprivate func summary() {
        let open = legs.filter { !$0.done }
        let live = open.filter { $0.state == "live" }.count
        let state = live > 0 ? "live" : open.contains(where: { $0.state == "negotiating" }) ? "negotiating" : "connecting"
        writeStatus(state, live: live, total: open.count)
    }

    fileprivate func notice(screen: String, reason: String) {
        guard var s = ShareStatus.read() else { return }
        s.noticeScreen = screen
        s.noticeReason = reason
        s.updatedAt = Date()
        s.write()
    }

    private func writeStatus(_ state: String, live: Int = 0, total: Int = 0) {
        let prev = ShareStatus.read()
        ShareStatus(state: state, host: host, screenName: screenName, live: live, total: total, ended: nil,
                    noticeScreen: prev?.noticeScreen, noticeReason: prev?.noticeReason, updatedAt: Date()).write()
    }

    /// One leg ended; the share ends with the last one.
    fileprivate func legEnded(_ leg: Leg, reason: String) {
        if leg.done { return }
        leg.done = true
        leg.reason = reason
        leg.close()
        if ended { return }
        if legs.allSatisfy({ $0.done }) {
            let reasons = Set(legs.compactMap { $0.reason })
            finish(reasons.count == 1 ? reason : "sharer_left")
            return
        }
        if reason == "spotlight_changed" { notice(screen: leg.leg.screenName, reason: "single_presenter") }
        summary()
    }

    /// Idempotent.
    private func finish(_ reason: String) {
        if ended { return }
        ended = true
        for l in legs { l.close() }
        legs.removeAll()
        track = nil
        frameLock.lock()
        capturer = nil
        source = nil
        frameLock.unlock()
        factory = nil
        RTCCleanupSSL()
        http.invalidateAndCancel()
        let cb = onEnded
        DispatchQueue.main.async { cb(reason) }
    }

    fileprivate var peerFactory: RTCPeerConnectionFactory? { factory }
    fileprivate var videoTrack: RTCVideoTrack? { track }
    fileprivate var origin: String { start.origin }
    fileprivate var currentWsPath: String { wsPath }
    fileprivate var queue: DispatchQueue { ctl }
    fileprivate var isEnded: Bool { ended }
    fileprivate func open(leg: ShareProtocol.Leg) { openLeg(leg) }

    // MARK: -

    /// One screen: its signalling socket and its peer connection. Everything on the session's ctl queue.
    fileprivate final class Leg: NSObject, RTCPeerConnectionDelegate {
        let leg: ShareProtocol.Leg
        unowned let session: BroadcastSession
        var state = "connecting"
        var done = false
        var reason: String?
        private var ws: URLSessionWebSocketTask?
        private var pc: RTCPeerConnection?
        private var pendingRemote: [RTCIceCandidate] = []
        private var remoteSet = false
        private var pingTimer: DispatchSourceTimer?

        init(_ leg: ShareProtocol.Leg, session: BroadcastSession) {
            self.leg = leg
            self.session = session
        }

        private func onCtl(_ block: @escaping () -> Void) { session.queue.async(execute: block) }

        func open() {
            guard let url = ShareProtocol.wsURL(origin: session.origin, wsPath: session.currentWsPath) else {
                session.legEnded(self, reason: "signalling_failed"); return
            }
            let task = URLSession.shared.webSocketTask(with: url)
            ws = task
            task.resume()
            // The ticket is the FIRST MESSAGE, never part of the URL (access logs).
            send(ShareProtocol.auth(ticket: leg.ticket))
            receive()
            let t = DispatchSource.makeTimerSource(queue: session.queue)
            t.schedule(deadline: .now() + 20, repeating: 20)
            t.setEventHandler { [weak self] in self?.ws?.sendPing { _ in } }
            t.resume()
            pingTimer = t
        }

        private func send(_ text: String) {
            ws?.send(.string(text)) { [weak self] error in
                guard let self = self, error != nil else { return }
                self.onCtl { self.session.legEnded(self, reason: "signalling_failed") }
            }
        }

        private func receive() {
            ws?.receive { [weak self] result in
                guard let self = self else { return }
                switch result {
                case .success(.string(let text)):
                    let m = ShareProtocol.parseIncoming(text)
                    self.onCtl { self.on(m) }
                    self.receive()
                case .success:
                    self.receive()
                case .failure:
                    self.onCtl { self.session.legEnded(self, reason: self.reason ?? "signalling_closed") }
                }
            }
        }

        private func on(_ m: ShareProtocol.Incoming) {
            if done || session.isEnded { return }
            switch m {
            case .ready: state = "connecting"; session.summary()
            case .screenJoined: state = "negotiating"; session.summary()
            case .playing: state = "live"; session.summary()
            case .offer(let sdp): answer(sdp)
            case .candidate(let sdp, let mid, let mline):
                let c = RTCIceCandidate(sdp: sdp, sdpMLineIndex: Int32(mline), sdpMid: mid)
                if remoteSet, let pc = pc { pc.add(c) { _ in } } else { pendingRemote.append(c) }
            case .ended(let r): reason = r; session.legEnded(self, reason: r)
            case .addLeg(let l): session.open(leg: l)
            case .legSkipped(let screen, let r): session.notice(screen: screen, reason: r)
            case .room, .other: break
            }
        }

        private func answer(_ sdp: String) {
            guard pc == nil, let f = session.peerFactory else { return }
            let cfg = RTCConfiguration()
            cfg.iceServers = leg.iceServers.map { RTCIceServer(urlStrings: $0.urls, username: $0.username, credential: $0.credential) }
            cfg.sdpSemantics = .unifiedPlan
            let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
            guard let conn = f.peerConnection(with: cfg, constraints: constraints, delegate: self) else { fail(); return }
            pc = conn
            conn.setRemoteDescription(RTCSessionDescription(type: .offer, sdp: sdp)) { [weak self] error in
                guard let self = self else { return }
                self.onCtl { if error != nil { self.fail() } else { self.afterRemote(conn) } }
            }
        }

        /// The screen offered recvonly video + audio: this screen on the video one, the audio one off.
        private func afterRemote(_ conn: RTCPeerConnection) {
            if done || session.isEnded { return }
            remoteSet = true
            for t in conn.transceivers {
                if t.mediaType == .video, let track = session.videoTrack {
                    t.sender.track = track
                    t.setDirection(.sendOnly, error: nil)
                } else {
                    t.setDirection(.inactive, error: nil)
                }
            }
            let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
            conn.answer(for: constraints) { [weak self] answer, error in
                guard let self = self else { return }
                self.onCtl {
                    guard error == nil, let ans = answer, !self.done, !self.session.isEnded else { if error != nil { self.fail() }; return }
                    conn.setLocalDescription(ans) { error in
                        self.onCtl {
                            if error != nil { self.fail(); return }
                            self.send(ShareProtocol.answer(sdp: ans.sdp))
                            for c in self.pendingRemote { conn.add(c) { _ in } }
                            self.pendingRemote.removeAll()
                        }
                    }
                }
            }
        }

        func fail() {
            send(ShareProtocol.state("failed"))
            reason = "connection_failed"
            session.legEnded(self, reason: "connection_failed")
        }

        func sendStop() { send(ShareProtocol.stop()) }

        func close() {
            pingTimer?.cancel()
            pingTimer = nil
            ws?.cancel(with: .normalClosure, reason: nil)
            ws = nil
            pc?.close()
            pc = nil
        }

        // MARK: RTCPeerConnectionDelegate (WebRTC's threads: hop to ctl)

        func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {
            let msg = ShareProtocol.candidate(sdp: candidate.sdp, mid: candidate.sdpMid, mline: Int(candidate.sdpMLineIndex))
            onCtl { if !self.done { self.send(msg) } }
        }

        func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCPeerConnectionState) {
            onCtl {
                switch newState {
                case .connected: self.send(ShareProtocol.state("connected"))
                case .failed: if !self.done { self.fail() }
                default: break
                }
            }
        }

        func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
        func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
        func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
        func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
        func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {}
        func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {}
        func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
        func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {}
    }
}
