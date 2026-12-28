' TrustTask: the one checkpoint for what the server sends. See TrustTask.xml.

sub init()
    m.top.functionName = "runTrust"
end sub

sub runTrust()
    port = CreateObject("roMessagePort")
    m.top.observeField("request", port)
    m.g = ST_TrustNew(ST_RegRead("trust"), ST_TrustKeys())
    ' What a lock goes back to. Too big for the registry (16 KB for the whole app). cachefs: outlives a restart of the
    ' app, not always one of the Roku; gone = a locked screen has nothing to go back to, and says so.
    m.goodFile = "cachefs:/st-good.json"
    m.good = invalid
    if CreateObject("roFileSystem").Exists(m.goodFile) then m.good = ParseJson(ReadAsciiFile(m.goodFile))
    if not ST_IsAA(m.good) then m.good = {}
    m.id = ""
    m.token = ""
    m.dropEpoch = -1
    m.top.ready = true
    while true
        msg = wait(0, port)
        if type(msg) = "roSGNodeEvent" then
            q = msg.GetData()
            if ST_IsAA(q) then answer(q)
        end if
    end while
end sub

sub answer(q as object)
    g = m.g
    r = { op: q.op }
    if q.op = "init" then
        m.id = q.id
        m.token = q.token
        ST_TrustNoteServer(g, q.server, false)
        if ST_TrustLocked(g) then r.payload = lockedPayload()
    else if q.op = "person" then
        m.id = ""
        m.token = ""
        was = ST_Str(g.s, "server")
        ST_TrustNoteServer(g, q.url, q.startOver)
        if q.startOver or was <> ST_Str(g.s, "server") then forgetGood()
    else if q.op = "note" then
        before = noteMark()
        r.did = ST_TrustNote(g, q.note)
        r.changed = noteMark() <> before
        if r.changed then ST_TrustAnswered(g)
        r.slot = q.slot
        r.seq = q.seq
        if r.did = "lock" then
            m.good.locked = ST_OfflineSafe(ST_TrustBefore(m.good.h, q.note))
            saveGood()
            r.payload = m.good.locked
        end if
    else if q.op = "heard" then
        for each u in ST_TrustLockUrls(g)                ' not a late word from an address this screen has left
            if u = q.url then ST_TrustAnswered(g)
        end for
    else if q.op = "event" then
        onEvent(q, r)
    end if
    if g.changed then
        g.changed = false
        ST_RegWrite("trust", FormatJson(g.s))
    end if
    r.reports = g.reports
    g.reports = []
    r.state = ST_TrustState(g)
    r.keep = keepList()
    m.top.result = r
end sub

sub onEvent(q as object, r as object)
    g = m.g
    r.name = q.name
    r.epoch = q.epoch
    r.ok = false
    if q.epoch = m.dropEpoch then return                ' said by the server this screen has just left
    r.data = q.data
    r.ok = true
    if Left(q.name, 2) = "__" then return               ' the socket's own
    got = ST_TrustAdmit(g, q.name, q.data, m.id, m.token)
    r.ok = got.ok
    r.data = got.data
    if not got.ok then return
    d = got.data
    if q.name = "device:registered" then
        if ST_Str(d, "device_id") <> "" then m.id = d.device_id
        if ST_Str(d, "device_token") <> "" then m.token = d.device_token
    else if q.name = "device:unpaired" or (q.name = "device:auth-error" and not ST_AuthErrorIsTransient(d)) then
        m.id = ""                                       ' MainScene forgets it too
        m.token = ""
    else if q.name = "device:playlist-update" then
        p = ST_TrustPlaylist(g, d, m.id)
        r.ok = p <> invalid
        r.data = p
        if p <> invalid and g.good and not ST_IsTrue(p.suspended) then remember(p)
    else if q.name = "device:command" and ST_Str(d, "type") = "set_server_url" then
        r.data = moved(d, q.epoch)
        r.ok = r.data <> invalid
    end if
end sub

' The move to make, or invalid.
function moved(d as object, epoch as integer) as dynamic
    g = m.g
    if ST_TrustMove(g, d, m.id) <> "" then return invalid
    signed = invalid
    url = ""
    if ST_IsAA(d.payload) then url = ST_Str(d.payload, "url")
    if ST_TrustSigns(g) then signed = d.signed else if url = "" then url = ST_Str(d, "url")
    url = ST_NormaliseServerUrl(url)
    if url = "" then return invalid
    ST_TrustMoved(g, url, signed)
    if ST_Str(g.s, "org") = "" then forgetGood()        ' somebody else's server from here on
    m.id = ""
    m.token = ""
    m.dropEpoch = epoch
    return { type: "set_server_url", payload: { url: url } }
end function

' Did a note change anything? (a line that keeps bringing the same one is asked less often)
function noteMark() as string
    s = m.g.s
    return ST_NumToStr(s.serial) + "|" + ST_NumToStr(s.org_serial) + "|" + ST_Str(s, "org_serial_for") + "|" + FormatJson(s.retired <> invalid)
end function

' ---------------------------------------------------------------- what a lock goes back to

function lockedPayload() as object
    if ST_IsAA(m.good.locked) then return m.good.locked
    return ST_OfflineSafe({})
end function

sub remember(p as object)
    was = FormatJson(m.good.h)
    m.good.h = ST_TrustHistory(m.good.h, m.g.s.seq, ST_OfflineSafe(p))
    m.good.Delete("locked")
    if FormatJson(m.good.h) <> was then saveGood()
end sub

sub saveGood()
    if not WriteAsciiFile(m.goodFile, FormatJson(m.good)) then ST_Log("signing", "no room to remember the last good content")
end sub

sub forgetGood()
    m.good = {}
    DeleteFile(m.goodFile)
end sub

function keepList() as object
    out = []
    if not ST_IsArray(m.good.h) then return out
    for each e in m.good.h
        if ST_IsAA(e) then
            for each w in ST_MediaWants(e.p, "")
                out.Push(w.sha)
            end for
        end if
    end for
    return out
end function
