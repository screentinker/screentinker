' ScreenTinker Roku player — entry point.
'
' Deep-link / ECP launch parameters (POST http://<roku>:8060/launch/<channel>?server=...):
'   server   a ScreenTinker server address, saved as this player's server (first-run shortcut, and how
'            a LAN helper or an installer script sets a fleet up without typing on a remote)
'   reset    "identity" forgets the pairing (same as deleting the display in the dashboard)
'
' Roku's own deep links (contentId + mediaType, from search, voice or the certification tests) are
' accepted too. A signage player has no catalogue to open a title from: whatever the link names, it
' opens the player, which then plays what the dashboard assigned (certification 5.1).

sub Main(args as dynamic)
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.SetMessagePort(port)
    scene = screen.CreateScene("MainScene")
    screen.Show()

    launch = {}
    if ST_IsAA(args) then
        if ST_IsString(args.server) then launch.server = args.server
        if ST_IsString(args.reset) then launch.reset = args.reset
        if ST_IsString(args.debug) then launch.debug = args.debug
        logDeepLink(args)
    end if
    scene.lastExit = lastExit()
    scene.launchArgs = launch
    scene.observeField("exitRequested", port)

    ' A launch while running (ECP /input or a second /launch) arrives as roInputEvent.
    input = CreateObject("roInput")
    input.SetMessagePort(port)

    ' Memory: log what this app may use, and hear about it when that runs low. Not much else to do
    ' about it from here, but a signage player runs for weeks, so a slow leak shows up in the log
    ' before Roku kills the app. Guarded: these methods arrived over several Roku OS releases.
    mem = CreateObject("roAppMemoryMonitor")
    if mem <> invalid then
        mem.SetMessagePort(port)
        if FindMemberFunction(mem, "EnableMemoryWarningEvent") <> invalid then mem.EnableMemoryWarningEvent(true)
        if FindMemberFunction(mem, "EnableLowGeneralMemoryEvent") <> invalid then mem.EnableLowGeneralMemoryEvent(true)
        logMemory(mem, "launch")
    end if

    while true
        msg = wait(0, port)
        t = type(msg)
        if t = "roSGScreenEvent" then
            if msg.IsScreenClosed() then return
        else if t = "roSGNodeEvent" then
            if msg.GetField() = "exitRequested" and msg.GetData() = true then
                screen.Close()
                return
            end if
        else if t = "roAppMemoryMonitorEvent" then
            logMemory(mem, "warning")
        else if t = "roInputEvent" then
            info = msg.GetInfo()
            if ST_IsAA(info) then
                logDeepLink(info)
                again = {}
                if ST_IsString(info.server) then again.server = info.server
                if ST_IsString(info.reset) then again.reset = info.reset
                if again.Count() > 0 then scene.launchArgs = again
            end if
        end if
    end while
end sub

' Why Roku closed this app the last time, in Roku's own words ("exit_code=EXIT_IDLE_AUTO_EXIT ..."), or "" (#1307).
' The names of the fields are not taken for granted: every short one is passed on. The console text is left out.
function lastExit() as string
    am = CreateObject("roAppManager")
    if am = invalid then return ""
    if FindMemberFunction(am, "GetLastExitInfo") = invalid then return ""        ' before Roku OS 13
    info = am.GetLastExitInfo()
    if not ST_IsAA(info) then return ""
    line = ""
    for each k in info
        v = info[k]
        t = type(v)
        if LCase(k) <> "console_log" and (ST_IsString(v) or t = "Integer" or t = "roInt" or t = "roInteger" or t = "LongInteger" or t = "roLongInteger") then
            if line <> "" then line = line + " "
            line = line + k + "=" + Left(memValue(v), 80)
        end if
    end for
    if line <> "" then ST_Log("launch", "last exit: " + line)
    return Left(line, 400)
end function

sub logDeepLink(a as object)
    if ST_IsString(a.contentId) or ST_IsString(a.mediaType) then
        c = ""
        mt = ""
        if ST_IsString(a.contentId) then c = a.contentId
        if ST_IsString(a.mediaType) then mt = a.mediaType
        ST_Log("launch", "deep link contentId=" + c + " mediaType=" + mt + ", opening the player")
    end if
end sub

sub logMemory(mem as object, why as string)
    if mem = invalid then return
    parts = []
    if FindMemberFunction(mem, "GetChannelMemoryLimit") <> invalid then
        lim = mem.GetChannelMemoryLimit()
        if ST_IsAA(lim) then
            for each k in lim
                parts.Push(k + "=" + memValue(lim[k]))
            end for
        end if
    end if
    if FindMemberFunction(mem, "GetMemoryLimitPercent") <> invalid then parts.Push("used%=" + memValue(mem.GetMemoryLimitPercent()))
    if FindMemberFunction(mem, "GetChannelAvailableMemory") <> invalid then parts.Push("availableKB=" + memValue(mem.GetChannelAvailableMemory()))
    line = "memory " + why + ":"
    for each p in parts
        line = line + " " + p
    end for
    ST_Log("main", line)
end sub

function memValue(v as dynamic) as string
    if v = invalid then return "?"
    if ST_IsString(v) then return v
    t = type(v)
    if t = "Boolean" or t = "roBoolean" then
        if v then return "true" else return "false"
    end if
    return ST_NumToStr(v)
end function
