import ReplayKit

/// "Share my screen": iOS hands this extension the whole screen once the person pressed Start Broadcast
/// in the app's picker. The extension takes the start the app left in the shared Keychain (the host the
/// person confirmed, and the code or the picked screens), spends it once, and streams to every leg the
/// server gives back (BroadcastSession). It runs in its own process with a ~50 MB memory limit, so the
/// picture is scaled down (long side 1280) and sent at 15 frames a second.
final class SampleHandler: RPBroadcastSampleHandler {
    private var session: BroadcastSession?
    private var host = ""
    private var stopTimer: DispatchSourceTimer?
    private var finished = false

    override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
        ShareStatus.clear()
        guard let start = SessionVault().takePendingShare(), start.isUsable else {
            end(reason: "not_started")
            return
        }
        host = ShareLink.displayHost(start.origin)
        let s = BroadcastSession(start: start) { [weak self] reason in self?.end(reason: reason) }
        session = s
        s.begin()

        // The app's Stop button (ShareStatus.requestStop), checked once a second; the status's
        // timestamp is refreshed at the same time so the app can tell a running share from a stale one.
        let t = DispatchSource.makeTimerSource(queue: .global(qos: .utility))
        t.schedule(deadline: .now() + 1, repeating: 1)
        t.setEventHandler { [weak self] in
            guard let self = self else { return }
            if ShareStatus.takeStopRequest() { self.session?.stop(reason: "stopped_by_sharer") }
            self.session?.touchStatus()
        }
        t.resume()
        stopTimer = t
    }

    override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
        if sampleBufferType == .video { session?.push(sampleBuffer) }
    }

    override func broadcastPaused() {}
    override func broadcastResumed() {}

    /// Stopped from the system (the red status bar, Control Center).
    override func broadcastFinished() {
        finished = true
        session?.stop(reason: "stopped_by_sharer")
        cleanUp()
    }

    /// The share is over (the last leg ended, a refusal, Stop in the app): tell iOS why. iOS shows the
    /// message to the person, so it is the same wording the app uses.
    private func end(reason: String) {
        if finished { return }
        finished = true
        let text = ShareStatus.endText(reason, host: host)
        var status = ShareStatus.read() ?? ShareStatus(state: "ended", host: host, screenName: "", live: 0, total: 0,
                                                     ended: nil, noticeScreen: nil, noticeReason: nil, updatedAt: Date())
        status.state = "ended"
        status.ended = reason
        status.updatedAt = Date()
        status.write()
        cleanUp()
        finishBroadcastWithError(NSError(domain: "com.screentinker.manager.broadcast", code: 1,
                                         userInfo: [NSLocalizedDescriptionKey: text]))
    }

    private func cleanUp() {
        stopTimer?.cancel()
        stopTimer = nil
    }
}
