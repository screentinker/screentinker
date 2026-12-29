' Does this screen still trust its server? The Roku twin of Guard in tizen/js/trust.js, same rules and words.
' Task threads only: it checks signatures (p256.brs). `g` is the guard, g.s what is kept in the registry.
'
' Two things differ, because a Roku is asked to do more or keeps less: a server move is checked here (as on the Raspberry
' Pi, trust/guard.py), and the signed fingerprints are written onto the items (st_sha) instead of being stored.

function ST_TrustNew(kept as string, keys as object) as object
    s = invalid
    if kept <> "" then s = ParseJson(kept)
    if not ST_IsAA(s) then s = {}
    return { s: s, keys: keys, facts: {}, said: {}, bad: {}, reports: [], changed: false, cmdAt: 0&, known: {}, certOk: {}, curve: invalid, good: false }
end function

' ---------------------------------------------------------------- small helpers

function ST_Strip(pem as dynamic) as string
    if not ST_IsString(pem) then return ""
    return CreateObject("roRegex", "-----[^-]+-----|\s", "").ReplaceAll(pem, "")
end function

function ST_TrustKey(g as object, b64 as string) as dynamic
    if not g.known.DoesExist(b64) then
        if g.known.Count() >= 8 then g.known = {}
        g.known.SetModeCaseSensitive()
        g.known[b64] = ST_EcKey(b64)
    end if
    return g.known[b64]
end function

function ST_TrustVerify(g as object, label as string, text as dynamic, sig as dynamic, b64 as string) as boolean
    if not ST_IsString(text) or not ST_IsString(sig) then return false
    key = ST_TrustKey(g, b64)
    if key = invalid then return false
    if g.curve = invalid then g.curve = ST_EcTableG()        ' only once something signed turns up
    msg = CreateObject("roByteArray")
    msg.FromAsciiString(label + Chr(10) + text)        ' the string's own UTF-8 bytes
    return ST_EcVerify(key, g.curve, msg, sig)
end function

function ST_TrustOurs(url as string) as boolean
    doc = CreateObject("roRegex", "^https?://([^/?#\\]*)", "i").Match(url)
    if doc.Count() < 2 then return false
    h = CreateObject("roRegex", "^.*@", "").Replace(doc[1], "")
    h = LCase(CreateObject("roRegex", ":\d*$", "").Replace(h, ""))
    return h = "screentinker.com" or Right(h, 17) = ".screentinker.com"
end function

function ST_NoSlash(url as string) as string
    while Right(url, 1) = "/"
        url = Left(url, Len(url) - 1)
    end while
    return url
end function

' The same value, whatever the order of its keys.
function ST_Same(a as dynamic, b as dynamic) as boolean
    return FormatJson(a) = FormatJson(b)
end function

sub ST_TrustForget(g as object, more as object)
    for each k in ["signer", "seq", "org", "org_locked", "org_serial", "org_serial_for", "enforce", "cmd_at", "dev", "own_key", "own_urls", "heard"]
        g.s.Delete(k)
    end for
    for each k in more
        g.s.Delete(k)
    end for
    g.facts = {}
    g.cmdAt = 0&
    g.changed = true
end sub

' ---------------------------------------------------------------- what was refused, for the lock service

' As three letters: playlist/widget/file/move/command, unsigned/signature wrong, refused/only reported.
function ST_TrustCode(doc as string) as string
    r = "o"
    if Left(doc, 8) = "REFUSED " then
        r = "r"
        rest = Mid(doc, 9)
    else if Left(doc, 13) = "would refuse " then
        rest = Mid(doc, 14)
    else
        return ""
    end if
    if Instr(1, doc, "until it is checked") > 0 then return ""
    k = "c"
    if Left(rest, 13) = "this playlist" then k = "p"
    if Left(rest, 9) = "this file" or Left(rest, 13) = "this download" then k = "f"
    if CreateObject("roRegex", "^widget\b", "").IsMatch(rest) then k = "w"
    if CreateObject("roRegex", "^move\b", "").IsMatch(rest) then k = "m"
    if Instr(1, doc, "it is not signed") > 0 then return k + "u" + r
    return k + "s" + r
end function

sub ST_TrustSay(g as object, doc as string)
    c = ST_TrustCode(doc)
    if c <> "" then
        now = ST_NowMs()
        b = g.bad[c]
        if b <> invalid and now - b[2] < 3600000& then g.bad[c] = [b[0] + 1, b[1], now] else g.bad[c] = [1, now, now]
    end if
    if g.said.Count() >= 200 or g.said.DoesExist(doc) then return
    g.said[doc] = true
    g.reports.Push(doc)
end sub

' ---------------------------------------------------------------- state

function ST_TrustLocked(g as object) as boolean
    return ST_Truthy(g.s.locked) or ST_Truthy(g.s.org_locked)
end function

function ST_Truthy(v as dynamic) as boolean
    if v = invalid then return false
    if ST_IsString(v) then return v <> ""
    if ST_IsNumber(v) then return v <> 0
    if type(v) = "Boolean" or type(v) = "roBoolean" then return v
    return true
end function

function ST_TrustHosted(g as object) as boolean
    return ST_Truthy(g.s.hosted)
end function

' Hosted: our emergency key may lock it. Self-hosted: nobody, unless its own signer named its owner's key.
function ST_TrustLockable(g as object) as boolean
    return ST_TrustHosted(g) or ST_Truthy(g.s.own_key)
end function

' A lock service has answered this screen before. Only then is one worth waiting for at a start.
function ST_TrustHeard(g as object) as boolean
    return ST_Truthy(g.s.heard)
end function

sub ST_TrustAnswered(g as object)
    if ST_TrustHeard(g) or not ST_TrustLockable(g) then return
    g.s.heard = true
    g.changed = true
end sub

' Where to ask for a lock. A self-hosted screen never contacts us, only an address its owner gave.
function ST_TrustLockUrls(g as object) as object
    if ST_TrustHosted(g) then return g.keys.lockUrls
    if ST_Truthy(g.s.own_key) and ST_IsArray(g.s.own_urls) then return g.s.own_urls
    return []
end function

function ST_TrustEnforce(g as object) as boolean
    return ST_Truthy(g.s.enforce)
end function

' This server has shown that it signs.
function ST_TrustSigns(g as object) as boolean
    return (ST_IsNumber(g.s.seq) and g.s.seq > 0) or ST_TrustEnforce(g) or ST_Truthy(g.s.signer)
end function

function ST_TrustSerial(g as object) as dynamic
    if ST_IsNumber(g.s.serial) then return g.s.serial
    return 0
end function

function ST_TrustOrgSerial(g as object) as dynamic
    if ST_Str(g.s, "org_serial_for") = ST_Str(g.s, "org") and ST_IsNumber(g.s.org_serial) then return g.s.org_serial
    return 0
end function

function ST_TrustNo(g as object) as string
    if ST_TrustEnforce(g) then return "REFUSED"
    return "would refuse"
end function

' What the rest of the player needs to know; small, it goes with every answer.
function ST_TrustState(g as object) as object
    return {
        locked: ST_TrustLocked(g), enforce: ST_TrustEnforce(g), signs: ST_TrustSigns(g), lockable: ST_TrustLockable(g), heard: ST_TrustHeard(g),
        urls: ST_TrustLockUrls(g), verified: ST_Str(g.s, "dev"), org: ST_Str(g.s, "org"), after: ST_NumToStr(ST_TrustSerial(g)),
        oafter: ST_NumToStr(ST_TrustOrgSerial(g)), retired: ST_IsAA(g.s.retired), bad: g.bad
    }
end function

' The address, chosen by a person: a new one starts over.
sub ST_TrustNoteServer(g as object, url as string, startOver as boolean)
    now = ST_NoSlash(url)
    was = ST_Str(g.s, "server")
    if startOver or (was <> "" and now <> "" and was <> now) then ST_TrustForget(g, ["hosted", "locked", "serial", "move_at"])
    if now <> "" and was <> now then
        g.s.server = now
        g.changed = true
    end if
    if ST_TrustOurs(now) and not ST_TrustHosted(g) then
        g.s.hosted = true
        g.changed = true
    end if
end sub

' From a good signature of a self-hosted signer. The first key stays: a signer taken over later can move the address,
' never replace the key.
sub ST_TrustOwnLock(g as object, o as dynamic)
    if ST_TrustHosted(g) or not ST_IsAA(o) then return
    k = ST_Str(g.s, "own_key")
    if k = "" then k = ST_Strip(o.key)
    if ST_TrustKey(g, k) = invalid then return
    urls = []
    if ST_IsArray(o.urls) then
        for each u in o.urls
            if ST_IsString(u) and urls.Count() < 2 and (Left(u, 7) = "http://" or Left(u, 8) = "https://") then urls.Push(ST_NoSlash(u))
        end for
    end if
    g.s.own_key = k
    g.s.own_urls = urls
end sub

' ---------------------------------------------------------------- the lock service's notes

function ST_TrustNote(g as object, n as dynamic) as string
    doc = invalid
    sig = invalid
    if ST_IsAA(n) then
        doc = n.m
        sig = n.sig
    end if
    o = invalid
    if ST_IsString(doc) then o = ParseJson(doc)
    s = g.s
    rel = g.keys.release
    if ST_IsAA(o) and ST_Str(o, "type") = "retire-release" then         ' only the SPARE release key can cancel the main one
        mainKey = ST_TrustKey(g, rel[0])
        if ST_Str(o, "key") <> mainKey.id or not ST_TrustVerify(g, "st-statement/1", doc, sig, rel[1]) then return "not signed by the spare release key"
        if s.retired <> invalid then return "old note"
        s.retired = { m: doc, sig: sig }
        g.certOk = {}
        g.changed = true
        return "retired"
    end if
    key = g.keys.emergency
    if not ST_TrustHosted(g) and ST_Str(s, "own_key") <> "" then key = s.own_key
    if not ST_TrustVerify(g, "st-statement/1", doc, sig, key) then
        if ST_TrustLockable(g) then return "not signed by the emergency key"
        return "self-hosted: ignored"
    end if
    if not ST_IsAA(o) then return "bad note"
    typ = ST_Str(o, "type")
    if (typ <> "lock" and typ <> "unlock") or not ST_IsNumber(o.serial) then return "bad note"
    if o.serial < 0 then return "bad note"
    if not ST_TrustLockable(g) then return "self-hosted: ignored"
    id = ST_Str(o, "id")
    if id = "" then id = "yes"
    scope = ST_Str(o, "scope")
    if Left(scope, 4) = "org:" then
        org = ST_Str(s, "org")
        if org = "" or scope <> "org:" + org then return "for another customer"
        if o.serial <= ST_TrustOrgSerial(g) then return "old note"
        s.org_serial = o.serial
        s.org_serial_for = org
        if typ = "lock" then s.org_locked = id else s.Delete("org_locked")
    else
        if scope <> "hosted" then return "bad note"
        if o.serial <= ST_TrustSerial(g) then return "old note"
        s.serial = o.serial
        if typ = "lock" then s.locked = id else s.Delete("locked")
        ' Every later note repeats the clean signer, so a screen that missed the all-clear still hears of it.
        clean = ST_Str(o, "signer")
        if clean <> "" and clean <> ST_Str(s, "signer") then
            s.signer = clean
            s.Delete("seq")
            s.Delete("cmd_at")
            s.Delete("move_at")
            g.cmdAt = 0&
        end if
    end if
    g.changed = true
    if typ = "unlock" and ST_TrustLocked(g) then return "still locked"
    return typ
end function

' ---------------------------------------------------------------- everything the server sends

function ST_TrustSigned(event as string) as boolean
    for each e in ["pip-show", "screenshare-start", "talk-start", "remote-start", "remote-touch", "remote-key", "live-publish", "command", "wifi-networks", "trigger-wire", "settings-pin", "content-delete", "screenshare-code"]
        if event = "device:" + e then return true
    end for
    return false
end function

' The one checkpoint: { ok, data }; ok = false: ignore it.
function ST_TrustAdmit(g as object, event as string, d as dynamic, deviceId as string, token as string) as object
    if ST_TrustLocked(g) then
        ' its OWN identity: the player saves what it is handed
        if event = "device:registered" and deviceId <> "" and token <> "" then return { ok: true, data: { device_id: deviceId, device_token: token } }
        if event = "device:heartbeat-ack" then return { ok: true, data: {} }
        return { ok: event = "device:throttled", data: d }
    end if
    if ST_TrustEnforce(g) and ST_IsAA(d) then
        if event = "device:unpaired" and ST_Str(d, "reason") = "deleted" then
            ST_TrustSay(g, "REFUSED wiping this screen: it is not signed. It asks to be paired again and keeps its content")
            return { ok: true, data: { reason: "not_found" } }
        end if
        if event = "device:paired" and d.DoesExist("settings_pin") then d.Delete("settings_pin")
    end if
    if ST_TrustSigned(event) then return ST_TrustCommand(g, event, d, deviceId)
    return { ok: true, data: d }
end function

function ST_TrustNotMe(g as object, doc as object, deviceId as string) as string
    if ST_Str(doc, "device") <> deviceId then return "signed for another screen"
    dev = ST_Str(g.s, "dev")
    if dev <> "" and dev <> deviceId then return "the server calls this screen by another name"
    return ""
end function

' What is wrong with this signed message, apart from what it says? Fills in `box.m`, the message itself.
function ST_TrustOpen(g as object, label as string, x as dynamic, opened as object) as string
    if not ST_IsAA(x) then return "it is not signed"
    if ST_IsString(x.m) then opened.m = ParseJson(x.m)
    if not ST_IsAA(opened.m) then return "unreadable signature"
    why = ST_TrustSigner(g, x)
    if why <> "" then return why
    if not ST_TrustVerify(g, label, x.m, x.sig, ST_Strip(x.pub)) then return "bad signature"
    return ""
end function

' Commands, overlays, remote control: what was SIGNED is what the player gets.
function ST_TrustCommand(g as object, event as string, d as dynamic, deviceId as string) as object
    b = d
    if not ST_IsAA(b) then b = {}
    typ = ""
    if event = "device:command" then typ = ST_Str(b, "type")
    ' Harmless, and what gets a screen out of trouble when the signer is down. A move has a check of its own.
    if typ = "refresh" or typ = "update" or typ = "identify" or typ = "reboot" or typ = "set_server_url" then return { ok: true, data: d }
    if (event = "device:live-publish" and ST_Str(b, "action") = "stop") or (event = "device:screenshare-code" and not ST_Truthy(b.code)) then return { ok: true, data: d }
    opened = { m: invalid }
    why = ST_TrustOpen(g, "st-command/1", b.signed, opened)
    doc = opened.m
    if why = "" then
        last = g.cmdAt
        if ST_IsNumber(g.s.cmd_at) and g.s.cmd_at > last then last = g.s.cmd_at
        why = ST_TrustNotMe(g, doc, deviceId)
        if why = "" then
            if ST_Str(doc, "event") <> event then
                why = "signed for something else"
            else if not ST_IsNumber(doc.at) or doc.at <= last then
                why = "already used"
            else if not ST_IsAA(doc.payload) then
                why = "unreadable signature"
            end if
        end if
    end if
    if why = "" then
        g.cmdAt = doc.at
        g.s.cmd_at = doc.at
        g.changed = true
        return { ok: true, data: doc.payload }
    end if
    if typ = "" then typ = Mid(event, 8)
    if ST_TrustSigns(g) then ST_TrustSay(g, ST_TrustNo(g) + " " + typ + ": " + why)
    return { ok: not ST_TrustEnforce(g), data: d }
end function

' Moving to another server, asked by this one. "" = go; else why not. Only a server that never signed may do it unsigned.
function ST_TrustMove(g as object, d as object, deviceId as string) as string
    if not ST_TrustSigns(g) then return ""
    opened = { m: invalid }
    why = ST_TrustOpen(g, "st-move/1", d.signed, opened)
    if why = "" then
        why = ST_TrustNotMe(g, opened.m, deviceId)
        if why = "" then
            last = 0&
            if ST_IsNumber(g.s.move_at) then last = g.s.move_at
            if not ST_Same(opened.m.payload, d.payload) then
                why = "signed for another address"
            else if not ST_IsNumber(opened.m.at) or opened.m.at <= last then
                why = "this move was already used"
            end if
        end if
    end if
    if why <> "" then
        ST_TrustSay(g, "REFUSED move: " + why)
        return why
    end if
    return ""
end function

' The address is saved: the new server is a first contact, unless it is ours too (same release key).
sub ST_TrustMoved(g as object, url as string, signedM as dynamic)
    at = invalid
    if ST_IsAA(signedM) and ST_IsString(signedM.m) then
        doc = ParseJson(signedM.m)
        if ST_IsAA(doc) and ST_IsNumber(doc.at) then at = doc.at
    end if
    stays = ST_TrustHosted(g) and ST_TrustOurs(url)
    if not stays then
        ST_TrustForget(g, [])
    else if at <> invalid then
        g.s.Delete("dev")                               ' the new server gives it a new id
    end if
    if at <> invalid then g.s.move_at = at
    ' An UNSIGNED move never puts a hosted screen out of the lock's reach.
    if at <> invalid or not ST_TrustHosted(g) then
        if ST_TrustOurs(url) then g.s.hosted = true else g.s.Delete("hosted")
    end if
    g.s.server = ST_NoSlash(url)
    g.changed = true
end sub

' Is this signer the one we trust? "" = yes.
function ST_TrustSigner(g as object, x as object) as string
    key = ST_TrustKey(g, ST_Strip(x.pub))
    if key = invalid then return "no signer key"
    if ST_TrustHosted(g) then
        if not ST_IsAA(x.cert) or not ST_IsString(x.cert.manifest) or not ST_IsString(x.cert.sig) then return "signer is not certified"
        mark = x.pub + x.cert.manifest + x.cert.sig
        ' The same certificate comes with every message: checked once.
        if ST_Str(g.certOk, "mark") <> mark then
            ok = false
            rel = g.keys.release
            if g.s.retired <> invalid then rel = [rel[1]]
            for each k in rel
                if not ok then ok = ST_TrustVerify(g, "st-signer-cert/1", x.cert.manifest, x.cert.sig, k)
            end for
            if ok then
                doc = ParseJson(x.cert.manifest)
                ok = ST_IsAA(doc) and ST_Str(doc, "pub") = x.pub
            end if
            if not ok then return "signer is not certified"
            g.certOk = { mark: mark }
        end if
    end if
    mine = ST_Str(g.s, "signer")
    if mine <> "" and mine <> key.id then
        if ST_TrustHosted(g) then return "signer was retired by the all-clear"
        return "signer changed"
    end if
    return ""
end function

' The playlist to use from one device:playlist-update, or invalid to keep the last good one.
function ST_TrustPlaylist(g as object, raw as dynamic, deviceId as string) as dynamic
    g.good = false
    x = invalid
    if ST_IsAA(raw) then x = raw.signed
    if not ST_Truthy(x) then
        if ST_TrustSigns(g) then ST_TrustSay(g, ST_TrustNo(g) + " this playlist: it is not signed")
        if ST_TrustEnforce(g) or not ST_IsAA(raw) then return invalid
        ST_TrustMark(raw, {}, 0)
        return raw
    end if
    opened = { m: invalid }
    why = ST_TrustOpen(g, "st-playlist/1", x, opened)
    doc = opened.m
    p = invalid
    if ST_IsAA(doc) and ST_IsAA(doc.payload) then p = doc.payload
    if p = invalid then why = "unreadable signature"
    if why = "" then why = ST_TrustJudge(g, doc, x, deviceId)
    if why = "" then
        g.good = true
        ST_TrustSay(g, "signature ok")
    else
        ST_TrustSay(g, ST_TrustNo(g) + " this playlist: " + why)
        if ST_TrustEnforce(g) then return invalid
    end if
    if p = invalid then return invalid
    if why = "" then ST_TrustMark(p, g.facts, 0) else ST_TrustMark(p, {}, 0)
    return p
end function

function ST_TrustJudge(g as object, doc as object, x as object, deviceId as string) as string
    s = g.s
    if ST_Str(doc, "device") <> deviceId then return "signed for another screen"
    dev = ST_Str(s, "dev")
    if dev <> "" and dev <> deviceId and ST_Str(doc, "was") <> dev then return "the server calls this screen by another name"
    if not ST_IsNumber(doc.seq) then return "older than what was already signed"
    if ST_IsNumber(s.seq) and doc.seq < s.seq then return "older than what was already signed"
    if ST_Str(s, "signer") = "" and not ST_TrustHosted(g) then s.signer = ST_TrustKey(g, ST_Strip(x.pub)).id      ' first contact is trusted
    s.dev = deviceId
    s.seq = doc.seq
    s.org = ST_Str(doc, "org")
    if (type(doc.enforce) = "Boolean" or type(doc.enforce) = "roBoolean") and doc.enforce then s.enforce = true else s.Delete("enforce")
    ST_TrustOwnLock(g, doc.lock)
    g.facts = {}
    if ST_IsAA(doc.facts) then g.facts = doc.facts
    g.changed = true
    if ST_IsArray(doc.notes) then
        for each n in doc.notes
            if ST_IsString(n) then ST_TrustSay(g, "signer note: " + Left(n, 80))
        end for
    end if
    return ""
end function

' Write each file's signed fingerprint onto the items that show it (st_sha), and take off any that came from outside.
sub ST_TrustMark(v as dynamic, facts as object, depth as integer)
    if depth > 40 then return
    if ST_IsArray(v) then
        for each e in v
            ST_TrustMark(e, facts, depth + 1)
        end for
    else if ST_IsAA(v) then
        v.Delete("st_sha")
        for each k in v.Keys()
            ST_TrustMark(v[k], facts, depth + 1)
        end for
        id = ST_Str(v, "content_id")
        if id <> "" and ST_IsAA(facts[id]) then
            sha = ST_Str(facts[id], "sha256")
            if CreateObject("roRegex", "^[0-9a-f]{64}$", "").IsMatch(sha) then v.st_sha = sha
        end if
    end if
end sub

' ---------------------------------------------------------------- what a lock goes back to

' The playlists to fall back on: the current one, and up to three from before it that each stayed up for at least an hour
' (`at` = when it was signed, in ms). A run of quick changes never pushes out the good one.
function ST_TrustHistory(old as dynamic, at as dynamic, p as object) as object
    h = []
    if ST_IsArray(old) then
        for each e in old
            if ST_IsAA(e) and ST_IsAA(e.p) then h.Push(e)
        end for
    end if
    if h.Count() > 0 then
        last = h[h.Count() - 1]
        if ST_Same([last.p.assignments, last.p.default_content], [p.assignments, p.default_content]) then return h
        ' An empty one that did not last (a screen on its pairing card) is never the one to go back to.
        none = not ST_IsAA(last.p.default_content) and (not ST_IsArray(last.p.assignments) or last.p.assignments.Count() = 0)
        if (h.Count() > 1 or none) and at - last.at < 3600000& then h.Pop()
    end if
    h.Push({ at: at, p: p })
    while h.Count() > 4
        h.Shift()
    end while
    return h
end function

' The last playlist from before the trouble. The owner can say when that was (`since`): then nothing newer plays, even if
' that leaves the screen empty. Otherwise an hour before the lock, or the oldest known. invalid = keep what is up.
function ST_TrustBefore(h as object, note as object) as dynamic
    o = invalid
    if ST_IsAA(note) and ST_IsString(note.m) then o = ParseJson(note.m)
    if not ST_IsAA(o) then return invalid
    said = ST_IsNumber(o.since)
    if said then since = o.since else since = o.serial - 3600000&
    good = invalid
    for each e in h
        if e.at <= since then good = e.p
    end for
    if good <> invalid then return good
    if said then return {}
    if h.Count() > 0 then return h[0].p
    return invalid
end function
