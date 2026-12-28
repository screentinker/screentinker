' MediaTask: files that were checked against their signed fingerprint. See MediaTask.xml.

sub init()
    m.top.functionName = "runMedia"
end sub

sub runMedia()
    m.port = CreateObject("roMessagePort")
    m.top.observeField("want", m.port)
    m.fs = CreateObject("roFileSystem")
    m.dir = "cachefs:/st-media"          ' private to this app; Roku may empty it when it needs the room
    m.want = m.top.want
    m.held = {}
    m.failed = {}
    m.tries = {}                          ' sha -> { n, at }: when it may be fetched again
    m.reports = []
    m.fresh = true
    while true
        if m.fresh then
            m.fresh = false
            tidy()
            say()
        end if
        f = nextFile()
        if f <> invalid then
            fetch(f)
            say()
        else
            hear(wait(15000, m.port))
            if lost() then say()
        end if
    end while
end sub

sub hear(msg as dynamic)
    if type(msg) <> "roSGNodeEvent" then return
    if not ST_IsAA(msg.GetData()) then return
    m.want = msg.GetData()
    m.fresh = true
end sub

sub say()
    m.top.got = { held: m.held, failed: m.failed, reports: m.reports }
    m.reports = []
end sub

function pathOf(f as object) as string
    return m.dir + "/" + f.sha + f.ext
end function

' Throw away what nobody wants, and take up what an earlier start left (checked again).
sub tidy()
    needDir()
    keep = {}
    for each sha in m.want.keep
        keep[sha] = true
    end for
    for each f in m.want.files
        keep[f.sha] = true
        if not m.held.DoesExist(f.sha) and m.fs.Exists(pathOf(f)) then
            if hashOf(pathOf(f)) = f.sha then m.held[f.sha] = pathOf(f) else DeleteFile(pathOf(f))
        end if
    end for
    for each name in m.fs.GetDirectoryListing(m.dir)
        if not keep.DoesExist(Left(name, 64)) then DeleteFile(m.dir + "/" + name)
    end for
    lost()
end sub

' Forget files that are no longer there. True when there were any.
function lost() as boolean
    gone = []
    for each sha in m.held
        if not m.fs.Exists(m.held[sha]) then gone.Push(sha)
    end for
    for each sha in gone
        m.held.Delete(sha)
    end for
    return gone.Count() > 0
end function

' Roku may have thrown the folder away with what was in it.
sub needDir()
    if not m.fs.Exists(m.dir) then m.fs.CreateDirectory(m.dir)
end sub

function nextFile() as dynamic
    now = ST_NowMs()
    for each f in m.want.files
        if not m.held.DoesExist(f.sha) then
            t = m.tries[f.sha]
            if t = invalid then return f
            if now >= t.at then return f
        end if
    end for
    return invalid
end function

sub fetch(f as object)
    ' Again after 1, 2, 4 ... 30 minutes, also for a file Roku threw away: two that do not fit together must not
    ' chase each other in and out for ever.
    n = 1
    if m.tries[f.sha] <> invalid then n = m.tries[f.sha].n + 1
    gap& = 60000&
    for i = 2 to n
        if gap& < 1800000& then gap& = gap& * 2&
    end for
    if gap& > 1800000& then gap& = 1800000&
    part = m.dir + "/" + f.sha + ".part"
    needDir()
    why = download(f.url, part)
    if why = "" then
        if hashOf(part) = f.sha then
            DeleteFile(pathOf(f))
            if not m.fs.Rename(part, pathOf(f)) then why = "there was no room for its file"
        else
            why = "its file is not the signed one"
            m.reports.Push("REFUSED this file, it is not the signed one: " + f.id)
        end if
    end if
    m.tries[f.sha] = { n: n, at: ST_NowMs() + gap& }
    if why = "" then
        m.held[f.sha] = pathOf(f)
        m.failed.Delete(f.sha)
        ST_Log("signing", f.id + ": file checked")
    else
        DeleteFile(part)
        m.failed[f.sha] = why
        ST_Log("signing", f.id + ": " + why)
    end if
end sub

' "" when all of it arrived.
function download(url as string, path as string) as string
    x = CreateObject("roUrlTransfer")
    x.SetUrl(url)
    x.SetMessagePort(m.port)
    if Left(LCase(url), 5) = "https" then
        x.SetCertificatesFile("common:/certs/ca-bundle.crt")
        x.InitClientCertificates()
    end if
    x.RetainBodyOnError(false)
    if not x.AsyncGetToFile(path) then return "there was no room for its file"
    upTo = ST_NowMs() + 1800000
    while ST_NowMs() < upTo
        msg = wait(1000, m.port)
        if type(msg) = "roUrlEvent" then
            if msg.GetSourceIdentity() = x.GetIdentity() then
                if msg.GetResponseCode() <> 200 then return "its file could not be loaded (" + msg.GetResponseCode().ToStr() + ")"
                size = ST_Num(msg.GetResponseHeaders(), "content-length", 0)
                st = m.fs.Stat(path)
                if ST_IsAA(st) and size > 0 and ST_Num(st, "size", 0) < size then return "there was no room for its file"
                return ""
            end if
        else
            hear(msg)
        end if
    end while
    x.AsyncCancel()
    return "its file took too long to load"
end function

' SHA-256 of a file, a piece at a time: a video does not fit in memory.
function hashOf(path as string) as string
    d = CreateObject("roEVPDigest")
    d.Setup("sha256")
    at = 0
    piece = 1048576
    while true
        ba = CreateObject("roByteArray")
        if not ba.ReadFile(path, at, piece) then exit while
        n = ba.Count()
        if n > 0 then d.Update(ba)
        at = at + n
        if n < piece then exit while
    end while
    return LCase(d.Final())
end function
