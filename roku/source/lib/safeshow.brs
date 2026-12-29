' What may be shown while the server is not simply believed (signing, docs/roku-player.md). No signatures here: the fingerprints on the
' items (st_sha) were put there by trustguard.brs after it checked the message. Safe on the render thread.
'
' mode   "" as always · "signed" only what was checked · "locked" the same, and nobody else's address either
' safe   { mode, held: fingerprint -> file kept by MediaTask (checked before it got its name), failed: fingerprint -> why }

' { state: "show" | "wait" (its file is on the way) | "never", uri, why }
function ST_SafeSource(item as object, safe as object, canVideo as boolean, tzTable as dynamic, tzTables as dynamic) as object
    kind = ST_ItemKind(item)
    if kind = "raster" then
        if ST_ClockTable(item, tzTable, tzTables) <> invalid then return { state: "show", uri: "", why: "" }
        return { state: "never", uri: "", why: "a page drawn by the server cannot be checked on a Roku" }
    end if
    if kind = "skip" then return { state: "never", uri: "", why: "this Roku cannot play it" }
    if kind <> "image" and not canVideo then return { state: "never", uri: "", why: "a second zone cannot play it, and its still picture cannot be checked" }
    sha = ST_Str(item, "st_sha")
    if sha <> "" and kind <> "stream" then
        if ST_Str(safe.held, sha) <> "" then return { state: "show", uri: safe.held[sha], why: "" }
        if ST_Str(safe.failed, sha) <> "" then return { state: "never", uri: "", why: safe.failed[sha] }
        return { state: "wait", uri: "", why: "its file is being checked" }
    end if
    ' Somebody else's address: the address itself is signed, what it answers is not.
    ru = ST_Str(item, "remote_url")
    if safe.mode <> "locked" and ru <> "" and sha = "" then return { state: "show", uri: ru, why: "" }
    return { state: "never", uri: "", why: "it has no signed fingerprint" }
end function

' The part of a playlist a locked screen may show: what has a signed fingerprint, and clocks this player draws itself.
function ST_OfflineSafe(p as dynamic) as object
    out = {}
    if not ST_IsAA(p) then p = {}
    for each k in ["layout", "orientation", "background_color", "timezone", "playback_order", "power_schedule", "preload_mode", "tz_table", "tz_tables"]
        if p.DoesExist(k) then out[k] = p[k]
    end for
    out.assignments = []
    if ST_IsArray(p.assignments) then
        for each a in p.assignments
            if ST_OfflineOk(a, p) then out.assignments.Push(a)
        end for
    end if
    if ST_OfflineOk(p.default_content, p) then out.default_content = p.default_content
    return out
end function

function ST_OfflineOk(a as dynamic, p as object) as boolean
    if not ST_IsAA(a) or ST_Str(a, "remote_url") <> "" then return false
    if ST_Str(a, "widget_id") <> "" then return ST_Str(a, "content_id") = "" and ST_ClockTable(a, p.tz_table, p.tz_tables) <> invalid
    kind = ST_ItemKind(a)
    return ST_Str(a, "content_id") <> "" and (kind = "image" or kind = "video" or kind = "audio") and ST_Str(a, "st_sha") <> ""
end function

' For the question to the lock service: what was refused since `after`. Empty nearly always.
function ST_TrustBad(bad as dynamic, after as longinteger, now as longinteger) as string
    out = []
    if not ST_IsAA(bad) then return ""
    ks = bad.Keys()
    ks.Sort()
    for each c in ks
        b = bad[c]
        if b[2] > after then
            n = b[0]
            if n > 999999 then n = 999999
            secs& = (now - b[1] + 500&) \ 1000&
            out.Push(c + ":" + n.ToStr() + ":" + secs&.ToStr())
        end if
    end for
    return out.Join(",")
end function

' The files of a playlist, for MediaTask: [{ sha, url, ext, size, id }].
function ST_MediaWants(p as dynamic, serverUrl as string) as object
    out = []
    if not ST_IsAA(p) then return out
    list = []
    if ST_IsArray(p.assignments) then list.Append(p.assignments)
    if ST_IsAA(p.default_content) then list.Push(p.default_content)
    for each a in list
        if ST_IsAA(a) then
            kind = ST_ItemKind(a)
            if ST_Str(a, "st_sha") <> "" and (kind = "image" or kind = "video" or kind = "audio") then
                ext = ".img"
                if kind <> "image" then ext = "." + ST_StreamFormat(a)
                out.Push({ sha: a.st_sha, url: ST_MediaUrl(serverUrl, a), ext: ext, size: a.file_size, id: ST_Str(a, "content_id") })
            end if
        end if
    end for
    return out
end function

' ---------------------------------------------------------------- clocks this player can draw itself

' The offsets for a clock widget's zone: the screen's table, a payload tz_tables entry, or UTC for a clock with no zone (as
' renderClock() does). invalid when this player cannot draw it: no table for its zone, or not in English (other
' languages' month and day names come from Intl on the server). Then it is a server frame.
function ST_ClockTable(item as object, screenTable as dynamic, all as dynamic) as dynamic
    if ST_Str(item, "widget_type") <> "clock" then return invalid
    c = ST_ClockConfig(item)
    loc = LCase(ST_Str(c, "locale"))
    if loc = "" then
        di = CreateObject("roDeviceInfo")
        loc = LCase(di.GetCurrentLocale())
    end if
    if loc <> "" and Left(loc, 2) <> "en" then return invalid
    zone = ST_Str(c, "timezone")
    if zone = "" or zone = "UTC" or zone = "Etc/UTC" then return { zone: "UTC", spans: [{ from_ms: 0&, offset_min: 0 }] }
    if ST_IsAA(screenTable) and ST_Str(screenTable, "zone") = zone then return screenTable
    if ST_IsAA(all) and ST_IsAA(all[zone]) then return all[zone]
    return invalid
end function

function ST_ClockConfig(item as object) as object
    c = item.widget_config
    if ST_IsString(c) then c = ParseJson(c)
    if not ST_IsAA(c) then c = {}
    return c
end function
