' LockTask: one line to the lock service (Line in tizen/js/trust.js). See LockTask.xml.

sub init()
    m.top.functionName = "runLock"
end sub

sub runLock()
    m.port = CreateObject("roMessagePort")
    m.top.observeField("ask", m.port)
    m.a = m.top.ask
    m.slot = m.top.slot
    m.me = ST_RandomHex(16)
    m.seq = 0
    m.told = 0&
    if m.top.first then m.top.line = firstLook()
    m.pauseMs = 30000
    while true
        asked = askKey()
        at = ST_NowMs()
        r = askOnce(false, 90000)
        pause& = 0&
        if r.status = 200 or r.status = 204 then m.told = at        ' refusals up to here have been reported
        fine = r.status = 204
        if r.status = 200 and r.note <> invalid then fine = bring(r.note)
        if fine then
            m.pauseMs = 30000
            if r.status = 204 then
                pause& = r.retry * 1000&
                if pause& < 50& then pause& = 50&
                if pause& > 300000& then pause& = 300000&
            end if
        else if r.status >= 0 then
            pause& = m.pauseMs \ 2 + Rnd(m.pauseMs)
            m.pauseMs = m.pauseMs * 2
            if m.pauseMs > 300000 then m.pauseMs = 300000
        end if
        ' status -1: there is something new to ask with, so ask at once
        upTo& = ST_NowMs() + pause&
        while ST_NowMs() < upTo& and askKey() = asked
            hear(wait(1000, m.port))
        end while
    end while
end sub

' Before anything plays: up to six notes, until there is nothing newer.
function firstLook() as string
    for i = 1 to 6
        r = askOnce(true, 3000)
        if r.status = 204 then return "reached"
        if r.status <> 200 or r.note = invalid then
            if r.status > 0 then return "answered " + r.status.ToStr()
            return "not reachable"
        end if
        if not bring(r.note) then return "sent a note that changed nothing"
    end for
    return "sent too many notes"
end function

' Hand a note over and wait for what became of it. True = it changed something.
function bring(n as object) as boolean
    m.seq = m.seq + 1
    m.top.note = { slot: m.slot, seq: m.seq, note: n }
    upTo = ST_NowMs() + 60000
    while ST_NowMs() < upTo
        hear(wait(500, m.port))
        if ST_IsAA(m.a.reply) then
            if m.a.reply.seq = m.seq then return m.a.reply.changed
        end if
    end while
    return false
end function

sub hear(msg as dynamic)
    if type(msg) <> "roSGNodeEvent" then return
    a = msg.GetData()
    if not ST_IsAA(a) then return
    if a.reply = invalid then a.reply = m.a.reply
    m.a = a
end sub

function askKey() as string
    a = m.a
    return a.url + "|" + a.after + "|" + a.org + "|" + a.oafter + "|" + FormatJson(a.retired)
end function

' { status, note, retry }; status 0 = no answer, -1 = given up because there is something new to ask with.
function askOnce(now as boolean, timeoutMs as integer) as object
    a = m.a
    r = { status: 0, note: invalid, retry: 0 }
    url = a.url + "/v1/note?after=" + a.after + "&org=" + a.org + "&oafter=" + a.oafter
    if a.retired then url = url + "&r=1" else url = url + "&r=0"
    if now then
        url = url + "&d=&now=1"
    else
        url = url + "&d=" + m.me
        bad = ST_TrustBad(a.bad, m.told, ST_NowMs())
        if bad <> "" then url = url + "&bad=" + bad
    end if
    x = CreateObject("roUrlTransfer")
    x.SetUrl(url + "&t=" + ST_NowMs().ToStr() + ST_RandomHex(6))
    x.SetMessagePort(m.port)
    if Left(LCase(url), 5) = "https" then
        x.SetCertificatesFile("common:/certs/ca-bundle.crt")
        x.InitClientCertificates()
    end if
    if not x.AsyncGetToString() then return r
    key = askKey()
    upTo = ST_NowMs() + timeoutMs
    while ST_NowMs() < upTo
        msg = wait(1000, m.port)
        if type(msg) = "roUrlEvent" then
            if msg.GetSourceIdentity() = x.GetIdentity() then
                if msg.GetResponseCode() > 0 then r.status = msg.GetResponseCode()
                if r.status = 204 and not a.heard then m.top.heard = { url: a.url }
                r.retry = Int(ST_Num(msg.GetResponseHeaders(), "retry-after", 0))
                if r.status = 200 and Len(msg.GetString()) <= 8192 then
                    n = ParseJson(msg.GetString())
                    if ST_IsAA(n) then r.note = n
                end if
                return r
            end if
        else
            hear(msg)
            if not now and askKey() <> key then
                x.AsyncCancel()
                r.status = -1
                return r
            end if
        end if
    end while
    x.AsyncCancel()
    return r
end function
