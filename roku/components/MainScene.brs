' MainScene — the player: setup -> pairing -> playing, and everything the server says over the socket.

sub init()
    m.registered = false   ' this session has had device:registered; heartbeats wait for it
    m.stage = m.top.findNode("stage")
    m.pairing = m.top.findNode("pairing")
    m.blackout = m.top.findNode("blackout")
    m.overlay = m.top.findNode("overlay")
    m.backdrop = m.top.findNode("backdrop")
    m.heartbeat = m.top.findNode("heartbeat")
    m.reregister = m.top.findNode("reregister")
    m.powerTick = m.top.findNode("powerTick")

    m.zones = []
    m.signature = ""
    m.payload = invalid
    m.tzTable = invalid
    m.powerSchedule = invalid
    m.powerOff = false
    m.screenOffByCommand = false
    m.suspended = false
    m.suspendedText = ""
    m.lastBackMs = 0&
    m.deviceName = ""
    m.launchSignalled = false
    m.dialogBeacon = false
    ' Roku's autoplay policy (certification 4.8): with Autoplay switched off in the Roku's settings,
    ' nothing may start playing until the viewer asks. Asked once per launch, by pressing OK.
    m.awaitingStart = not ST_AutoPlayEnabled()
    ' The "Now serving" chime: one sound for the whole screen, at most once per 3 s across zones.
    m.queueChimeSound = m.top.findNode("queueChimeSound")
    m.queueChimeAt = -1&

    m.cfg = {
        server: ST_RegRead("server_url"),
        deviceId: ST_RegRead("device_id"),
        deviceToken: ST_RegRead("device_token"),
        pairingCode: ST_RegRead("pairing_code"),
        paired: ST_RegRead("paired") = "1"
    }

    m.heartbeat.observeField("fire", "onHeartbeat")
    m.reregister.observeField("fire", "onReregister")
    m.powerTick.observeField("fire", "onPowerTick")

    ' The launch is complete once a first screen is up and answering the remote. If the server is
    ' slow, that screen is "Connecting to …", which is a fully rendered screen too.
    m.launchTimer = m.top.findNode("launchTimer")
    m.launchTimer.observeField("fire", "signalLaunchComplete")

    startTrust()

    m.top.setFocus(true)
    if m.cfg.server = "" then
        openSetup()
    else
        showStatus("Connecting to " + m.cfg.server + "…")
        m.launchTimer.control = "start"
    end if
end sub

' The AppLaunchComplete beacon (certification 3.2 is measured with it), once per launch.
sub signalLaunchComplete()
    if m.launchSignalled then return
    m.launchSignalled = true
    m.launchTimer.control = "stop"
    ST_Log("launch", "complete")
    m.top.signalBeacon("AppLaunchComplete")
end sub

sub exitApp()
    ST_Log("launch", "exit")
    m.top.exitRequested = true
end sub

' ---------------------------------------------------------------- launch arguments / setup

sub onLaunchArgs()
    a = m.top.launchArgs
    if not ST_IsAA(a) then return
    if ST_Str(a, "reset") = "identity" then
        forgetIdentity()
        askTrust({ op: "person", url: m.cfg.server, startOver: true })
    end if
    if ST_Str(a, "debug") = "1" then ST_RegWrite("debug_socket", "1")
    if ST_Str(a, "debug") = "0" then ST_RegDelete("debug_socket")
    s = ST_NormaliseServerUrl(ST_Str(a, "server"))
    if s <> "" then
        if m.setup <> invalid then
            d = m.setup
            m.setup = invalid
            d.close = true
            endSetupDialog()
        end if
        if s <> m.cfg.server then
            moveToServer(s, true)
        else if m.socket = invalid then
            startSocket()
        end if
    end if
end sub

sub openSetup()
    ' StandardKeyboardDialog, not the legacy KeyboardDialog: Roku's static analysis flags KeyboardDialog
    ' as invalid for voice entry (requirement 4.12). Its message is an ARRAY of lines.
    d = CreateObject("roSGNode", "StandardKeyboardDialog")
    d.title = "ScreenTinker server"
    d.message = ["Enter your ScreenTinker server address. Using the ScreenTinker cloud? Keep screentinker.com."]
    d.buttons = ["Connect", "Cancel"]
    cur = m.cfg.server
    if cur = "" then cur = "https://screentinker.com"
    d.text = cur
    d.observeField("buttonSelected", "onSetupButton")
    d.observeField("wasClosed", "onSetupClosed")
    m.setup = d
    ' A dialog that waits for input before the first screen must be bracketed by AppDialog beacons,
    ' so the time a viewer spends typing is not counted as launch time.
    if not m.launchSignalled and not m.dialogBeacon then
        m.dialogBeacon = true
        m.top.signalBeacon("AppDialogInitiate")
    end if
    m.top.dialog = d
end sub

sub endSetupDialog()
    if m.dialogBeacon then
        m.dialogBeacon = false
        m.top.signalBeacon("AppDialogComplete")
    end if
end sub

' Back on the keyboard closes it without a button. With no server yet there is nothing behind it,
' so that is "leave the app", as Back must be (certification 4.6).
sub onSetupClosed()
    if m.setup = invalid then return
    m.setup = invalid
    endSetupDialog()
    if m.cfg.server = "" then exitApp()
end sub

sub onSetupButton()
    d = m.setup
    if d = invalid then return
    if d.buttonSelected = 0 then
        s = ST_NormaliseServerUrl(setupText(d))
        m.setup = invalid
        d.close = true
        if s = "" then
            openSetup()
            return
        end if
        endSetupDialog()
        if s <> m.cfg.server then
            moveToServer(s, true)
        else if m.socket = invalid then
            startSocket()
        end if
        signalLaunchComplete()
    else
        m.setup = invalid
        d.close = true
        endSetupDialog()
        ' Cancel on first run used to reopen the dialog, a loop with no way out but Home.
        if m.cfg.server = "" then exitApp()
    end if
end sub

' The typed address. StandardKeyboardDialog exposes it as `text`; its textEditBox holds the same.
function setupText(d as object) as string
    t = d.text
    if (t = invalid or t = "") and d.textEditBox <> invalid then t = d.textEditBox.text
    if t = invalid then return ""
    return t
end function

sub moveToServer(url as string, byPerson as boolean)
    ' A new server knows nothing about this display: start from a clean identity there.
    forgetIdentity()
    m.cfg.server = url
    ST_RegWrite("server_url", url)
    m.epoch = m.epoch + 1                   ' what the old server said and is still being checked is dropped
    m.held = invalid
    if byPerson then askTrust({ op: "person", url: url, startOver: false })
    stopSocket()
    startSocket()
end sub

sub forgetIdentity()
    m.cfg.deviceId = ""
    m.cfg.deviceToken = ""
    m.cfg.pairingCode = ""
    m.cfg.paired = false
    ST_RegDelete("device_id")
    ST_RegDelete("device_token")
    ST_RegDelete("pairing_code")
    ST_RegDelete("paired")
end sub

' ---------------------------------------------------------------- signing and the lock (docs/roku-player.md)

sub startTrust()
    m.epoch = 0
    m.mode = ""             ' "" | "signed" | "locked", as in source/lib/safeshow.brs
    m.stageMode = ""
    m.safetyText = ""
    m.trustState = {}
    m.keep = []
    m.held = invalid        ' a new playlist waiting for its first checked file
    m.media = invalid
    m.files = { held: {}, failed: {} }
    m.locks = [invalid, invalid]
    m.lockAsk = ["", ""]
    m.looking = 0           ' lock lines still being asked before anything plays
    m.lookTimer = m.top.findNode("lookTimer")
    m.lookTimer.observeField("fire", "begin")
    m.trustQueue = []
    m.trust = CreateObject("roSGNode", "TrustTask")
    m.trust.observeField("ready", "onTrustReady")
    m.trust.observeField("result", "onTrustResult")
    m.trust.control = "run"
    askTrust({ op: "init", server: m.cfg.server, id: m.cfg.deviceId, token: m.cfg.deviceToken })
end sub

' A Task hears only what is set after it started listening.
sub askTrust(q as object)
    if m.trustQueue <> invalid then m.trustQueue.Push(q) else m.trust.request = q
end sub

sub onTrustReady()
    q = m.trustQueue
    if q = invalid then return
    m.trustQueue = invalid
    for each x in q
        m.trust.request = x
    end for
end sub

sub onTrustResult(ev as object)
    r = ev.getData()
    if not ST_IsAA(r) then return
    m.trustState = r.state
    m.keep = r.keep
    m.mode = ""
    if r.state.locked then
        m.mode = "locked"
    else if r.state.enforce then
        m.mode = "signed"
    end if
    for each t in r.reports
        report(t)
    end for
    if r.op = "init" then
        if ST_IsAA(r.payload) then showLocked(r.payload)
        ' A screen we can lock asks before it plays: 5 s at most, and it plays whatever the answer. Only where a lock
        ' service has answered before; otherwise it is asked while the screen already plays.
        if r.state.lockable and r.state.heard and m.cfg.paired and m.cfg.server <> "" then
            m.looking = r.state.urls.Count()
            if not r.state.locked then showStatus("Verifying…")
            m.lookTimer.duration = 5
            m.lookTimer.control = "start"
        end if
    end if
    syncLocks(r)
    if r.op = "init" and m.looking = 0 then
        begin()
    else if r.op = "note" then
        ST_Log("signing", "note from the lock service: " + r.did)
        if r.did = "lock" then
            showLocked(r.payload)
        else if r.did = "unlock" then
            m.signature = ""
            hideStatus()
            if m.socket <> invalid then register()       ' the server answers with the playlist
        end if
    else if r.op = "event" and r.ok and r.epoch = m.epoch then
        onEvent(r.name, r.data)
    end if
end sub

sub report(text as string)
    ST_Log("signing", text)
    if m.registered then emit("device:log", { tag: "signing", level: "warn", message: text })
end sub

' Nothing plays before this.
sub begin()
    m.looking = 0
    m.lookTimer.control = "stop"
    if m.socket = invalid and m.setup = invalid and m.cfg.server <> "" then startSocket()
end sub

' One line per address. None for a self-hosted screen whose signer named no address of its owner's.
sub syncLocks(r as object)
    st = r.state
    for slot = 0 to 1
        url = ""
        if slot < st.urls.Count() then url = st.urls[slot]
        t = m.locks[slot]
        if url = "" then
            if t <> invalid then
                t.unobserveField("note")
                t.unobserveField("line")
                t.unobserveField("heard")
                t.control = "stop"
            end if
            m.locks[slot] = invalid
        else
            ask = { url: url, after: st.after, org: st.org, oafter: st.oafter, retired: st.retired, bad: st.bad, heard: st.heard }
            if r.op = "note" then
                if r.slot = slot then ask.reply = { seq: r.seq, changed: r.changed }
            end if
            now = FormatJson(ask)
            if t = invalid then
                t = CreateObject("roSGNode", "LockTask")
                t.slot = slot
                t.ask = ask
                t.first = m.looking > 0
                t.observeField("note", "onLockNote")
                t.observeField("line", "onLockLine")
                t.observeField("heard", "onLockHeard")
                t.control = "run"
                m.locks[slot] = t
            else if now <> m.lockAsk[slot] then
                t.ask = ask
            end if
            m.lockAsk[slot] = now
        end if
    end for
end sub

sub onLockNote(ev as object)
    n = ev.getData()
    askTrust({ op: "note", slot: n.slot, seq: n.seq, note: n.note })
end sub

sub onLockHeard(ev as object)
    askTrust({ op: "heard", url: ev.getData().url })
end sub

sub onLockLine(ev as object)
    ST_Log("signing", "before playing: lock service " + ev.getData())
    if m.looking = 0 then return
    m.looking = m.looking - 1
    if m.looking = 0 then
        begin()
    else if ev.getData() = "reached" then
        m.lookTimer.control = "stop"
        m.lookTimer.duration = 1                ' the other one gets a second more
        m.lookTimer.control = "start"
    end if
end sub

' A lock: nothing the server put up stays, and what plays is from before the trouble.
sub showLocked(p as object)
    m.held = invalid
    m.signature = ""
    m.screenOffByCommand = false
    applyBlank()
    hideStatus()
    clearStage()
    applyPayload(p)
end sub

function safeInfo() as object
    return { mode: m.mode, held: m.files.held, failed: m.files.failed }
end function

' Only what is checked may be shown: have its files fetched. With blocking off this never starts.
sub wantFiles(p as object)
    if m.mode = "" and m.media = invalid then return
    files = []
    if m.mode <> "" then
        files = ST_MediaWants(p, m.cfg.server)
        files.Append(ST_MediaWants(m.payload, m.cfg.server))
    end if
    want = { files: files, keep: m.keep }
    if m.media <> invalid then
        m.media.want = want
    else if files.Count() > 0 then
        m.media = CreateObject("roSGNode", "MediaTask")
        m.media.observeField("got", "onMediaState")
        m.media.want = want
        m.media.control = "run"
    end if
end sub

' "show" if anything of p can be shown now, "wait" if something may be soon, else "never".
function bestOf(p as object) as string
    best = "never"
    list = []
    if ST_IsArray(p.assignments) then list.Append(p.assignments)
    if ST_IsAA(p.default_content) then list.Push(p.default_content)
    for each a in list
        if ST_IsAA(a) then
            st = ST_SafeSource(a, safeInfo(), true, p.tz_table, p.tz_tables).state
            if st = "show" then return st
            if st = "wait" then best = st
        end if
    end for
    return best
end function

' A new playlist with no file ready yet: what was checked before stays up until the first one is.
function waitForFiles(p as object) as boolean
    m.held = invalid
    if m.mode <> "signed" or m.stageMode <> m.mode or m.zones.Count() = 0 or ST_IsTrue(p.suspended) then return false
    if payloadSignature(p) = m.signature or bestOf(p) <> "wait" then return false
    m.held = p
    return true
end function

sub onMediaState(ev as object)
    st = ev.getData()
    m.files = { held: st.held, failed: st.failed }
    for each t in st.reports
        report(t)
    end for
    if m.mode = "" then return
    for each z in m.zones
        z.safe = safeInfo()
    end for
    if m.held <> invalid then
        if bestOf(m.held) <> "wait" then applyPayload(m.held)
    else
        safetyCard()
    end if
end sub

' Say why the screen is empty, instead of leaving it black.
sub safetyCard()
    if m.suspended or m.awaitingStart or m.payload = invalid then return
    text = ""
    if m.mode <> "" and bestOf(m.payload) = "never" then
        if m.mode = "locked" then
            text = "Paused for safety. This screen comes back by itself."
        else if ST_IsArray(m.payload.assignments) and m.payload.assignments.Count() > 0 then
            text = "Nothing in this playlist can be checked on this Roku, so it is not shown."
        end if
    end if
    if text <> "" then
        showStatus(text)
    else if m.safetyText <> "" and m.overlay.message = m.safetyText then
        hideStatus()
    end if
    m.safetyText = text
end sub

' ---------------------------------------------------------------- socket

sub startSocket()
    m.socket = CreateObject("roSGNode", "SocketTask")
    m.socket.serverUrl = m.cfg.server
    m.socket.debug = ST_RegRead("debug_socket") = "1"
    m.socket.observeField("inbound", "onInbound")
    m.socket.control = "run"
    showStatus("Connecting to " + m.cfg.server + "…")
end sub

sub stopSocket()
    if m.socket <> invalid then
        m.socket.unobserveField("inbound")
        m.socket.control = "stop"
        m.socket = invalid
    end if
end sub

sub emit(name as string, data as object)
    if m.socket <> invalid then m.socket.outbound = { name: name, data: data }
end sub

sub onInbound()
    ev = m.socket.inbound
    if ST_IsAA(ev) then askTrust({ op: "event", name: ev.name, data: ev.data, epoch: m.epoch })
end sub

' One event that passed the check (TrustTask), in the order the server sent them.
sub onEvent(name as string, data as dynamic)
    if name <> "device:heartbeat-ack" then ST_Log("socket", name)
    if name = "__connect" then
        hideStatus()
        register()
        m.heartbeat.control = "start"
        m.reregister.control = "start"
    else if name = "__disconnect" then
        ' keep playing what we have; say so only on the info overlay
        m.offline = true
        m.registered = false
    else if name = "device:registered" then
        onRegistered(data)
    else if name = "device:paired" then
        onPaired(data)
    else if name = "device:unpaired" then
        forgetIdentity()
        m.signature = ""
        clearStage()
        register()
    else if name = "device:auth-error" then
        ' A heartbeat or event that reached the server before our register (a fresh session after an
        ' outage) is answered "Not authenticated. Send device:register first." That says nothing about
        ' our identity: register again and keep the pairing. Only a real rejection unpairs.
        if ST_AuthErrorIsTransient(data) then
            m.registered = false
            register()
            return
        end if
        forgetIdentity()
        m.signature = ""
        clearStage()
        register()
    else if name = "device:playlist-update" then
        applyPayload(data)
    else if name = "device:command" then
        onCommand(data)
    else if name = "device:mute-changed" then
        for each z in m.zones
            z.muteChange = data
        end for
    end if
end sub

sub register()
    d = {
        device_info: ST_DeviceInfo(),
        client_type: "roku",
        client_version: ST_AppVersion(),
        platform: "roku",
        capabilities: ST_Capabilities(),
        contract_version: "v4",
        fingerprint: ST_Fingerprint()
    }
    if m.cfg.deviceId <> "" then
        d.device_id = m.cfg.deviceId
        if m.cfg.deviceToken <> "" then d.device_token = m.cfg.deviceToken
    end if
    if not m.cfg.paired then
        ' Reuse the code across reconnects, so the operator is not chasing a new number.
        if m.cfg.pairingCode = "" then
            m.cfg.pairingCode = ST_NewPairingCode()
            ST_RegWrite("pairing_code", m.cfg.pairingCode)
        end if
        d.pairing_code = m.cfg.pairingCode
    end if
    ' The name this screen was last signed as, when the server calls it something else now.
    v = ST_Str(m.trustState, "verified")
    if v <> "" and v <> m.cfg.deviceId then d.verified_id = v
    emit("device:register", d)
end sub

sub onRegistered(data as object)
    if not ST_IsAA(data) then return
    m.registered = true
    if m.top.lastExit <> "" then
        ' Kept with the screen's other events. Nobody has the page open when it happens at night.
        if Instr(1, m.top.lastExit, "EXIT_UNKNOWN") = 0 then emit("device:event", { type: "app_error", reason: "app_closed", detail: "The last time the app was closed, Roku noted: " + m.top.lastExit })
        m.top.lastExit = ""
    end if
    id = ST_Str(data, "device_id")
    if id <> "" then
        m.cfg.deviceId = id
        ST_RegWrite("device_id", id)
    end if
    tok = ST_Str(data, "device_token")
    if tok <> "" then
        m.cfg.deviceToken = tok
        ST_RegWrite("device_token", tok)
    end if
    ' ⚠️ ONLY device:paired MAKES US PAIRED, never the status here. The server answers a re-register
    ' of an UNCLAIMED display it adopts (same pairing code + fingerprint: the first register reached
    ' it, its reply was lost with the session) with status "online" and deliberately no
    ' device:paired. Reading "not provisioning" as paired hid the code for good: the operator had
    ' nothing to claim and the display sat on an empty playlist (CI, 2026-10-12/13, three times).
    ' A claimed display gets device:paired straight after this, on every register (#143/#146).
    if ST_Str(data, "status") = "provisioning" then
        m.cfg.paired = false
        ST_RegWrite("paired", "0")
    end if
    if not m.cfg.paired then showPairing()
end sub

sub onPaired(data as object)
    if ST_IsAA(data) then m.deviceName = ST_Str(data, "name")
    wasPaired = m.cfg.paired
    markPaired()
    ' Pairing in the dashboard only tells us we are claimed; the first playlist comes from the next
    ' register. ⚠️ ONLY ON THE TRANSITION: the server re-sends device:paired on every register of an
    ' already-paired display (#146), so answering every one with a register would loop forever.
    if not wasPaired then register()
end sub

sub markPaired()
    m.cfg.paired = true
    ST_RegWrite("paired", "1")
    m.cfg.pairingCode = ""
    ST_RegDelete("pairing_code")
    m.pairing.visible = false
end sub

sub showPairing()
    ST_Log("pairing", "code " + m.cfg.pairingCode)
    m.signature = ""
    clearStage()
    m.pairing.code = m.cfg.pairingCode
    m.pairing.server = m.cfg.server
    m.pairing.visible = true
    signalLaunchComplete()
end sub

sub onReregister()
    ' Refreshes the time-zone table and the payload on a slow clock; pushes do the fast path.
    register()
end sub

sub onHeartbeat()
    if m.cfg.deviceId = "" then return
    ' Not until this session has registered: a beat sent ahead of register is refused.
    if not m.registered then return
    emit("device:heartbeat", { device_id: m.cfg.deviceId, client_ms: ST_NowMs(), telemetry: ST_Telemetry() })
end sub

' ---------------------------------------------------------------- payload -> stage

sub applyPayload(p as object)
    if not ST_IsAA(p) then return
    wantFiles(p)
    if waitForFiles(p) then return
    m.payload = p
    if ST_IsTrue(p.suspended) then
        ' Its assignments (the server's paused page for players that ignore the flag) are ignored.
        ' Nothing is cached on a Roku, so a relaunch waits for the server and gets this again.
        m.suspended = true
        m.suspendedText = ST_Str(p, "message", "This display is suspended.")
        detail = ST_Str(p, "detail")
        if detail <> "" then m.suspendedText = m.suspendedText + Chr(10) + detail
        m.signature = ""
        clearStage()
        showStatus(m.suspendedText)
        return
    end if
    if m.suspended then
        m.suspended = false
        hideStatus()
    end if
    m.tzTable = invalid
    if ST_IsAA(p.tz_table) then m.tzTable = p.tz_table
    m.powerSchedule = p.power_schedule
    m.backdrop.color = ST_ColorOr(ST_Str(p, "background_color"), "0x000000FF")

    n = 0
    if ST_IsArray(p.assignments) then n = p.assignments.Count()
    tzs = "none"
    if ST_IsAA(m.tzTable) and ST_IsArray(m.tzTable.spans) then tzs = ST_Str(m.tzTable, "zone") + "/" + m.tzTable.spans.Count().ToStr()
    ST_Log("payload", "items=" + n.ToStr() + " tz=" + tzs + " orientation=" + ST_Str(p, "orientation"))
    sig = payloadSignature(p)
    if sig = m.signature and m.zones.Count() > 0 and m.stageMode = m.mode then
        ' Same structure: hand the fresh items over without restarting playback (#234 — an edit to
        ' a mute flag or a data value must not send every screen back to item one).
        distributeItems(p, false)
    else
        ST_Log("payload", "structure changed, rebuilding the stage")
        m.signature = sig
        buildStage(p)
    end if
    onPowerTick()
    m.powerTick.control = "start"
    safetyCard()
end sub

' The structural fingerprint, the same fields the web player compares.
function payloadSignature(p as object) as string
    parts = []
    if ST_IsArray(p.assignments) then
        for each a in p.assignments
            if ST_IsAA(a) then
                parts.Push(ST_Str(a, "content_id") + "|" + ST_Str(a, "widget_id") + "|" + ST_Str(a, "widget_rev") + "|" + ST_Str(a, "zone_id") + "|" + ST_Str(a, "remote_url") + "|" + ST_Str(a, "filepath") + "|" + FormatJson(a.schedules) + "|" + ST_Str(a, "play_from") + "|" + ST_Str(a, "play_until") + "|" + FormatJson(a.enabled) + "|" + ST_Str(a, "fit_mode") + "|" + FormatJson(a.transition) + ST_TransparentSig(a))
            end if
        end for
    end if
    lay = ""
    if ST_IsAA(p.layout) and ST_IsArray(p.layout.zones) then
        for each z in p.layout.zones
            lay = lay + ST_Str(z, "id") + ":" + ST_Str(z, "x_percent") + ":" + ST_Str(z, "y_percent") + ":" + ST_Str(z, "width_percent") + ":" + ST_Str(z, "height_percent") + ":" + ST_Str(z, "z_index") + ":" + ST_Str(z, "fit_mode") + ";"
        end for
    end if
    dc = ""
    if ST_IsAA(p.default_content) then dc = ST_Str(p.default_content, "content_id") + ST_Str(p.default_content, "content_rev")
    ' #660: the colour is baked into every server-rendered frame (raster bg), so a new one rebuilds.
    ' Appended only when set, so a screen with none keeps the signature it had.
    bg = ST_Str(p, "background_color")
    if bg <> "" then dc = dc + "#bg" + bg
    return parts.Join(",") + "#" + lay + "#" + ST_Str(p, "orientation") + "#" + ST_Str(p, "playback_order") + "#" + dc
end function

' #660 "Transparent background" on an item: part of its signature only when set.
function ST_TransparentSig(a as object) as string
    if ST_Str(a, "transparent_bg") = "1" then return "|t"
    return ""
end function

sub clearStage()
    for each z in m.zones
        z.command = "stop"
    end for
    m.stage.removeChildrenIndex(m.stage.getChildCount(), 0)
    m.zones = []
    ' ⚠️ The signature is NOT cleared here: buildStage() calls this right after recording the new
    ' one, and clearing it made every payload look new — each push restarted playback at item one.
    ' Callers that tear the stage down for good (pairing, refresh, suspension) clear it themselves.
end sub

sub buildStage(p as object)
    clearStage()
    m.stageMode = m.mode
    ' Orientation: lay out on a logical canvas, then turn the whole stage. Positive Roku rotation is
    ' counter-clockwise; the server's degrees are clockwise (CSS), hence the minus.
    ori = ST_Str(p, "orientation", "landscape")
    deg = 0
    if ori = "portrait" then deg = 90
    if ori = "landscape-flipped" then deg = 180
    if ori = "portrait-flipped" then deg = 270
    W = 1920
    H = 1080
    if deg = 90 or deg = 270 then
        W = 1080
        H = 1920
    end if
    m.stage.scaleRotateCenter = [W / 2, H / 2]
    m.stage.rotation = -deg * 3.14159265 / 180
    m.stage.translation = [960 - W / 2, 540 - H / 2]
    m.canvasW = W
    m.canvasH = H

    zones = []
    if ST_IsAA(p.layout) and ST_IsArray(p.layout.zones) and p.layout.zones.Count() >= 2 then
        for each z in p.layout.zones
            x = Int(ST_Num(z, "x_percent") * W / 100)
            y = Int(ST_Num(z, "y_percent") * H / 100)
            zw = Int(ST_Num(z, "width_percent", 100) * W / 100)
            zh = Int(ST_Num(z, "height_percent", 100) * H / 100)
            zones.Push({ id: ST_Str(z, "id"), x: x, y: y, w: zw, h: zh, z: Int(ST_Num(z, "z_index")), fit: ST_Str(z, "fit_mode"), bg: ST_Str(z, "background_color") })
        end for
        ' paint order follows z_index
        zones.SortBy("z")
    else
        zones.Push({ id: "", x: 0, y: 0, w: W, h: H, z: 0, fit: "", bg: ST_Str(p, "background_color") })
    end if

    ' Roku decodes one video at a time. The largest zone gets it; smaller zones show thumbnails.
    ' The same zone plays audio items, so only one zone is ever heard; the others hold an audio
    ' item silently for its length.
    best = 0
    for i = 1 to zones.Count() - 1
        if zones[i].w * zones[i].h > zones[best].w * zones[best].h then best = i
    end for

    for i = 0 to zones.Count() - 1
        z = zones[i]
        node = CreateObject("roSGNode", "ZonePlayer")
        node.translation = [z.x, z.y]
        node.id = "zone_" + i.ToStr()
        node.config = {
            serverUrl: m.cfg.server, deviceId: m.cfg.deviceId, deviceToken: m.cfg.deviceToken,
            tzTable: m.tzTable, tzTables: p.tz_tables, playbackOrder: ST_Str(p, "playback_order", "sequential"),
            fit: z.fit, background: z.bg, layoutZone: z.id <> "", width: z.w, height: z.h,
            canVideo: (i = best), defaultContent: p.default_content, zoneId: z.id
        }
        node.safe = safeInfo()
        node.observeField("playEvent", "onPlayEvent")
        node.observeField("queueChime", "onQueueChime")
        m.stage.appendChild(node)
        m.zones.Push(node)
    end for
    distributeItems(p, true)
end sub

' Split payload.assignments across the zones. An item whose zone_id matches no zone goes to the
' first zone, as on every other player.
sub distributeItems(p as object, start as boolean)
    buckets = []
    for each z in m.zones
        buckets.Push([])
    end for
    if m.zones.Count() = 0 then return
    if ST_IsArray(p.assignments) then
        for each a in p.assignments
            target = 0
            zid = ST_Str(a, "zone_id")
            if zid <> "" then
                for i = 0 to m.zones.Count() - 1
                    if m.zones[i].config.zoneId = zid then target = i
                end for
            end if
            buckets[target].Push(a)
        end for
    end if
    for i = 0 to m.zones.Count() - 1
        cfg = m.zones[i].config
        cfg.tzTable = m.tzTable
        cfg.tzTables = p.tz_tables
        m.zones[i].config = cfg
        m.zones[i].items = buckets[i]
        if start and not m.awaitingStart then m.zones[i].command = "start"
    end for
    if start then signalLaunchComplete()
    ' Shown again after every payload: a reconnect clears the status line.
    if m.awaitingStart then
        if start then ST_Log("autoplay", "off on this Roku, waiting for OK")
        showStatus("Autoplay is off on this Roku." + Chr(10) + "Press OK to start playback.")
    end if
end sub

' The viewer asked for playback; from here on this launch plays as normal.
sub startPlayback()
    m.awaitingStart = false
    hideStatus()
    ST_Log("autoplay", "started by the viewer")
    for each z in m.zones
        z.command = "start"
        ' OK pressed while a power window or screen_off has the screen black: start, then hold
        if m.blackout.visible then z.command = "pause"
    end for
end sub

sub onPlayEvent(ev as object)
    pe = ev.getData()
    if not ST_IsAA(pe) or m.cfg.deviceId = "" then return
    it = pe.item
    zone = ev.getRoSGNode()
    d = {
        device_id: m.cfg.deviceId,
        event: pe.event,
        content_id: it.content_id,
        widget_id: it.widget_id,
        content_name: invalid,
        zone_id: invalid
    }
    nm = ST_Str(it, "filename", ST_Str(it, "widget_name", ST_Str(it, "title")))
    if nm <> "" then d.content_name = nm
    zid = ST_Str(zone.config, "zoneId")
    if zid <> "" then d.zone_id = zid
    if pe.event = "play_start" then
        d.duration_sec = it.duration_sec
    else
        d.completed = ST_IsTrue(pe.completed)
    end if
    ST_Log("play", pe.event + " " + nm)
    emit("device:play-event", d)
end sub

' A zone's queue widget had a number called (ZonePlayer startQueueWatch, which already checked the
' widget's chime switch, the staff "Chime on the screens" switch and the item's mute). Here the
' screen-wide rules: silent while blacked out (power window, screen_off), on a wall or sync-group
' follower, while suspended, pairing or waiting for OK with autoplay off; and one chime per 3 s.
sub onQueueChime(ev as object)
    req = ev.getData()
    if not ST_IsAA(req) or m.queueChimeSound = invalid then return
    now = ST_NowMs()
    flags = {
        blank: m.blackout.visible,
        follower: ST_QueueChimeFollower(m.payload),
        held: m.suspended or m.awaitingStart or m.pairing.visible
    }
    if not ST_QueueChimeGate(m.queueChimeAt, now, flags) then
        ST_Log("queue", "chime not played (blackout, follower, held or within 3 s)")
        return
    end if
    m.queueChimeAt = now
    m.queueChimeSound.volume = ST_QueueChimeVolume(req.volume)
    m.queueChimeSound.control = "play"
    ST_Log("queue", "chime at volume " + m.queueChimeSound.volume.ToStr())
end sub

' ---------------------------------------------------------------- power windows and screen off

sub onPowerTick()
    off = false
    if m.powerSchedule <> invalid then
        st = ST_PowerState(m.powerSchedule, ST_NowMs(), m.tzTable)
        if ST_IsAA(st) then off = not st.on
    end if
    if off <> m.powerOff then
        m.powerOff = off
        if off then ST_Log("power", "scheduled off") else ST_Log("power", "scheduled on")
        applyBlank()
    end if
end sub

' A Roku app cannot switch the TV off. "Off" is a black screen with playback paused, which on most
' panels is the closest an app can get; the TV's own power settings do the rest if an operator wants.
sub applyBlank()
    blank = m.powerOff or m.screenOffByCommand
    if blank = m.blackout.visible then return
    m.blackout.visible = blank
    for each z in m.zones
        if blank then z.command = "pause" else z.command = "resume"
    end for
end sub

' ---------------------------------------------------------------- commands

sub onCommand(d as object)
    if not ST_IsAA(d) then return
    t = ST_Str(d, "type")
    ST_Log("command", t)
    payload = d.payload
    if t = "refresh" then
        m.signature = ""
        clearStage()
        register()
    else if t = "screen_off" then
        m.screenOffByCommand = true
        applyBlank()
    else if t = "screen_on" or t = "launch" then
        m.screenOffByCommand = false
        applyBlank()
    else if t = "set_debug" then
        en = false
        if ST_IsAA(payload) then en = ST_IsTrue(payload.enabled) else en = ST_IsTrue(d.enabled)
        m.overlay.visible = en
        updateOverlay()
    else if t = "set_server_url" then
        url = ""
        if ST_IsAA(payload) then url = ST_Str(payload, "url")
        if url = "" then url = ST_Str(d, "url")
        url = ST_NormaliseServerUrl(url)
        if url <> "" then moveToServer(url, false)
    else
        ' reboot, volume, shutdown, screenshots…: not available to a Roku app. The dashboard hides
        ' these for this platform; anything that still arrives is reported, not pretended.
        emit("device:log", { tag: "command", level: "warn", message: "unsupported on Roku: " + t })
    end if
end sub

' ---------------------------------------------------------------- overlay / status

sub showStatus(text as string)
    m.overlay.message = text
    m.overlay.visible = true
end sub

sub hideStatus()
    m.overlay.message = ""
    m.overlay.visible = false
end sub

sub updateOverlay()
    lines = []
    lines.Push("ScreenTinker " + ST_AppVersion() + " · " + m.cfg.server)
    if m.deviceName <> "" then lines.Push("Display: " + m.deviceName)
    for each z in m.zones
        lines.Push(z.id + ": " + z.status)
    end for
    m.overlay.message = lines.Join(Chr(10))
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "options" then
        openSetup()
        return true
    else if key = "OK" and m.awaitingStart and m.zones.Count() > 0 then
        startPlayback()
        return true
    else if (key = "OK" or key = "info") and m.suspended then
        ' The suspension card stays: a remote press must not take it away.
        showStatus(m.suspendedText)
        return true
    else if key = "OK" or key = "info" then
        if m.overlay.visible then
            m.overlay.visible = false
        else
            updateOverlay()
            m.overlay.visible = true
        end if
        return true
    else if key = "back" then
        ' A signage screen must not quit on one stray press; two within 3 s exit, as Roku requires.
        now = ST_NowMs()
        if now - m.lastBackMs < 3000 then return false
        m.lastBackMs = now
        m.overlay.message = "Press Back again to exit ScreenTinker"
        m.overlay.visible = true
        return true
    end if
    return false
end function
