' Vector test runner for the pure libraries (tz, schedule, powerwindow, playorder).
'
' Reads pkg:/fixture.json, written by roku/tests/run-vectors.js, and prints one line per failure
' plus a COUNT line per vector file:
'   FAIL <file> | <id> | <detail>
'   COUNT <file> | <pass> | <fail>
'   DONE <cases>
' The node script parses these lines; run it rather than this file directly.

sub Main()
    raw = ReadAsciiFile("pkg:/fixture.json")
    fx = ParseJson(raw)
    if fx = invalid
        print "FATAL fixture.json missing or not JSON"
        return
    end if
    counts = {}
    order = []
    n = 0
    for each c in fx.cases
        n = n + 1
        detail = TST_RunCase(c)
        f = c.file
        if not counts.DoesExist(f)
            counts[f] = { pass: 0, fail: 0 }
            order.Push(f)
        end if
        if detail = ""
            counts[f].pass = counts[f].pass + 1
        else
            counts[f].fail = counts[f].fail + 1
            print "FAIL " + f + " | " + TST_S(c.id) + " | " + detail
        end if
    end for
    for each f in order
        print "COUNT " + f + " | " + StrI(counts[f].pass).Trim() + " | " + StrI(counts[f].fail).Trim()
    end for
    print "DONE " + StrI(n).Trim()
end sub

' "" = pass, else a description of the mismatch.
function TST_RunCase(c as object) as string
    k = c.kind
    if k = "localparts" then return TST_LocalParts(c)
    if k = "schedule" then return TST_Schedule(c)
    if k = "power" then return TST_Power(c)
    if k = "playorder" then return TST_PlayOrder(c)
    if k = "zonefill" then return TST_ZoneFill(c)
    if k = "queuechime" then return TST_QueueChime(c)
    if k = "queuechimecfg" then return TST_QueueChimeCfg(c)
    if k = "queuechimefollower" then return TST_QueueChimeFollower(c)
    if k = "p256" then return TST_P256(c)
    if k = "guard" then return TST_Guard(c)
    if k = "heard" then return TST_Heard(c)
    if k = "move" then return TST_Move(c)
    if k = "history" then return TST_History(c)
    if k = "show" then return TST_Show(c)
    if k = "offline" then return TST_Same("payload", ST_OfflineSafe(c.p), c.expect)
    return "unknown case kind " + TST_S(k)
end function

function TST_S(v as dynamic) as string
    if v = invalid then return "null"
    t = LCase(type(v))
    if t = "string" or t = "rostring" then return v
    if t = "boolean" or t = "roboolean"
        if v then return "true"
        return "false"
    end if
    if t = "integer" or t = "roint" or t = "rointeger" or t = "longinteger" or t = "rolonginteger" then return v.ToStr()
    if t = "float" or t = "rofloat" or t = "double" or t = "rodouble" then return Str(v).Trim()
    if t = "roarray"
        s = "["
        for i = 0 to v.Count() - 1
            if i > 0 then s = s + ","
            s = s + TST_S(v[i])
        end for
        return s + "]"
    end if
    return "<" + type(v) + ">"
end function

function TST_Long(v as dynamic) as longinteger
    x& = 0& + v
    return x&
end function

function TST_LocalParts(c as object) as string
    ms = TST_Long(c.utc_ms)
    p = ST_LocalParts(c.tz_table, ms)
    if p = invalid then return "ST_LocalParts returned invalid"
    e = c.expect
    bad = ""
    for each key in ["year", "month", "day", "hour", "minute", "second", "dow", "ymd", "hm", "minuteOfDay"]
        if TST_S(p[key]) <> TST_S(e[key]) then bad = bad + key + "=" + TST_S(p[key]) + " want " + TST_S(e[key]) + "; "
    end for
    off = ST_TzOffsetMin(c.tz_table, ms)
    if off <> e.offset_min then bad = bad + "offset=" + StrI(off).Trim() + " want " + TST_S(e.offset_min) + "; "
    if p.offset_min <> e.offset_min then bad = bad + "parts.offset_min=" + TST_S(p.offset_min) + "; "
    return bad
end function

function TST_Schedule(c as object) as string
    got = ST_ItemScheduleActive(c.item, TST_Long(c.utc_ms), c.tz_table)
    if got <> c.expect then return "active=" + TST_S(got) + " want " + TST_S(c.expect)
    return ""
end function

function TST_Power(c as object) as string
    r = ST_PowerState(c.schedule, TST_Long(c.utc_ms), c.tz_table)
    bad = ""
    if r.on <> c.expect.on then bad = bad + "on=" + TST_S(r.on) + " want " + TST_S(c.expect.on) + "; "
    if c.check_edge = true
        want = c.expect.next_edge_ms
        if want = invalid
            if r.next_edge_ms <> invalid then bad = bad + "next_edge_ms=" + TST_S(r.next_edge_ms) + " want null; "
        else if r.next_edge_ms = invalid
            bad = bad + "next_edge_ms=null want " + TST_S(want) + "; "
        else if r.next_edge_ms <> TST_Long(want)
            bad = bad + "next_edge_ms=" + TST_S(r.next_edge_ms) + " want " + TST_S(want) + "; "
        end if
    end if
    return bad
end function

' Park-Miller minimal standard LCG — the run-vectors.js twin produces the same doubles.
function TST_Lcg(seed as dynamic) as object
    return {
        s: TST_Long(seed),
        next: function() as double
            m.s = (m.s * 48271&) Mod 2147483647&
            return CDbl(m.s) / 2147483647#
        end function
    }
end function

function TST_PlayOrder(c as object) as string
    st = ST_PlayOrderNew()
    st.rnd = TST_Lcg(c.seed)
    fromIdx = -1
    got = []
    for each allows in c.steps
        idx = ST_PlayOrderNext(c.items, fromIdx, allows, c.mode, st)
        got.Push(idx)
        if idx >= 0 then fromIdx = idx
    end for
    if TST_S(got) <> TST_S(c.expect) then return "got " + TST_S(got) + " want " + TST_S(c.expect)
    ' weightOf parity
    if c.weights <> invalid
        for i = 0 to c.items.Count() - 1
            w = ST_PlayOrderWeightOf(c.items[i])
            if w <> c.weights[i] then return "weightOf(" + StrI(i).Trim() + ")=" + StrI(w).Trim() + " want " + TST_S(c.weights[i])
        end for
    end if
    return ""
end function

' #657: ST_ZoneFill (util.brs) — the fill behind a zone.
' One screen through a run of queue polls, wired the way ZonePlayer (step, per mount) and
' MainScene (gate, screen-wide) wire it.
function TST_QueueChime(c as object) as string
    cc = ST_QueueChimeConfig(c.config)
    state = ST_QueueChimeNew()
    muted = ST_IsTrue(c.muted)
    lastMs& = -1&
    bad = ""
    if ST_QueueChimeVolume(cc.volume) <> c.volume then bad = "volume=" + TST_S(cc.volume) + " want " + TST_S(c.volume) + "; "
    for i = 0 to c.steps.Count() - 1
        s = c.steps[i]
        if ST_IsTrue(s.remount) then
            state = ST_QueueChimeNew()
            muted = ST_IsTrue(c.muted)
        end if
        if s.mute <> invalid then muted = s.mute
        ms& = TST_Long(s.ms)
        out = ST_QueueChimeStep(state, s.resp, { chimeOn: cc.chime, volume: cc.volume, muted: muted })
        played = false
        if out.chime then
            flags = { blank: ST_IsTrue(s.blank), follower: ST_IsTrue(s.follower), held: ST_IsTrue(s.held) }
            if ST_QueueChimeGate(lastMs&, ms&, flags) then
                played = true
                lastMs& = ms&
            end if
        end if
        if played <> c.expect[i] then bad = bad + "step " + i.ToStr() + " played=" + TST_S(played) + " want " + TST_S(c.expect[i]) + "; "
    end for
    return bad
end function

function TST_QueueChimeCfg(c as object) as string
    got = ST_QueueChimeConfig(c.config)
    bad = ""
    if got.chime <> c.expect.chime then bad = bad + "chime=" + TST_S(got.chime) + " want " + TST_S(c.expect.chime) + "; "
    if got.volume <> c.expect.volume then bad = bad + "volume=" + TST_S(got.volume) + " want " + TST_S(c.expect.volume) + "; "
    return bad
end function

function TST_QueueChimeFollower(c as object) as string
    got = ST_QueueChimeFollower(c.payload)
    if got <> c.want then return "follower=" + TST_S(got) + " want " + TST_S(c.want)
    return ""
end function

function TST_ZoneFill(c as object) as string
    got = ST_ZoneFill(c.layoutZone, c.background)
    if got <> c.want then return "got " + got + " want " + c.want
    return ""
end function

' ---------------------------------------------------------------- signatures and the lock

function TST_Same(what as string, got as dynamic, want as dynamic) as string
    if FormatJson(got) = FormatJson(want) then return ""
    return what + "=" + Left(FormatJson(got), 300) + " want " + Left(FormatJson(want), 300) + "; "
end function

' Keys are prepared once for the whole run: making a key's table is the slow part.
function TST_NewGuard(keys as object) as object
    g = ST_TrustNew("", keys)
    if m.shared = invalid then
        m.shared = {}
        m.shared.SetModeCaseSensitive()
        m.curve = ST_EcTableG()
    end if
    g.known = m.shared
    g.curve = m.curve
    return g
end function

function TST_P256(c as object) as string
    if m.curve = invalid then TST_NewGuard({})
    key = ST_EcKey(c.key)
    if (key <> invalid) <> c.usable then return "the key was taken, or not, wrongly"
    got = false
    if key <> invalid then
        ba = CreateObject("roByteArray")
        ba.FromAsciiString(c.text)
        got = ST_EcVerify(key, m.curve, ba, c.sig)
    end if
    if got <> c.expect then return "verified=" + TST_S(got) + " want " + TST_S(c.expect)
    return ""
end function

function TST_Digest(s as object) as object
    o = {}
    for each k in ["locked", "org_locked", "serial", "org", "org_serial", "org_serial_for", "seq", "signer", "enforce", "dev", "hosted", "own_key", "own_urls", "server"]
        if s.DoesExist(k) then o[k] = s[k]
    end for
    return o
end function

function TST_Guard(c as object) as string
    g = TST_NewGuard(c.keys)
    for i = 0 to c.steps.Count() - 1
        s = c.steps[i]
        e = c.expect[i]
        res = invalid
        if s.op = "server" then
            ST_TrustNoteServer(g, s.a, ST_IsTrue(s.b))
        else if s.op = "note" then
            res = ST_TrustNote(g, s.a)
        else if s.op = "admit" then
            res = ST_TrustAdmit(g, s.a, s.b, s.dev, s.tok)
            if not res.ok then res.data = invalid
        else
            res = ST_TrustPlaylist(g, s.a, s.dev)
        end if
        bad = TST_Same("result", res, e.res) + TST_Same("state", TST_Digest(g.s), e.state) + TST_Same("said", g.reports, e.said)
        codes = []
        ks = g.bad.Keys()
        ks.Sort()
        for each k in ks
            codes.Push(k + g.bad[k][0].ToStr())
        end for
        st = ST_TrustState(g)
        bad = bad + TST_Same("codes", codes.Join(","), e.codes) + TST_Same("flags", [st.locked, st.lockable, st.urls, st.signs], [e.locked, e.lockable, e.urls, e.signs])
        if bad <> "" then return "step " + i.ToStr() + " (" + s.op + "): " + bad
        g.reports = []
        ' as after a restart of the app; what was said once stays said, as in the reference
        again = ST_TrustNew(FormatJson(g.s), c.keys)
        g.s = again.s
    end for
    return ""
end function

function TST_Heard(c as object) as string
    g = TST_NewGuard(c.keys)
    for i = 0 to c.steps.Count() - 1
        s = c.steps[i]
        if s[0] = "server" then
            ST_TrustNoteServer(g, s[1], s[2])
        else if s[0] = "moved" then
            ST_TrustMoved(g, s[1], invalid)
        else
            ST_TrustAnswered(g)
        end if
        g.s = ST_TrustNew(FormatJson(g.s), c.keys).s
        if ST_TrustState(g).heard <> c.expect[i] then return "step " + i.ToStr() + ": heard=" + TST_S(ST_TrustState(g).heard)
    end for
    return ""
end function

function TST_Move(c as object) as string
    g = TST_NewGuard(c.keys)
    ST_TrustNoteServer(g, c.server, false)
    if c.playlist <> invalid then
        if ST_TrustPlaylist(g, c.playlist, "d") = invalid or not g.good then return "the first playlist was refused"
    end if
    for each x in c.moves
        why = ST_TrustMove(g, x.d, "d")
        if why <> x.why then return "why=" + why + " want " + x.why
        if why = "" then
            signed = invalid
            if ST_TrustSigns(g) then signed = x.d.signed
            ST_TrustMoved(g, x.url, signed)
            if ST_TrustHosted(g) <> x.hosted then return "hosted=" + TST_S(ST_TrustHosted(g))
            if ST_Str(g.s, "server") <> x.url then return "server=" + ST_Str(g.s, "server")
            if ST_IsTrue(x.signer) then ST_TrustPlaylist(g, c.playlist, "d")
        else if ST_Str(g.s, "server") = x.url then
            return "moved although refused"
        end if
    end for
    return ""
end function

function TST_History(c as object) as string
    h = invalid
    for each a in c.adds
        h = ST_TrustHistory(h, a.at, a.p)
    end for
    return TST_Same("history", h, c.expect.h) + TST_Same("back to", ST_TrustBefore(h, c.note), c.expect.back)
end function

function TST_Show(c as object) as string
    got = ST_SafeSource(c.item, c.safe, c.canVideo, c.tz, invalid)
    return TST_Same("shown", [got.state, got.uri], [c.expect.state, c.expect.uri])
end function
