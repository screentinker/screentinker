sub init()
    m.codeLabel = m.top.findNode("codeLabel")
    m.howLabel = m.top.findNode("howLabel")
    m.qrPoster = m.top.findNode("qrPoster")
    m.qrLabel = m.top.findNode("qrLabel")
    m.qrPoster.observeField("loadStatus", "onQrStatus")
end sub

' #962: the server draws the QR (it knows its public address); only a 6-digit code is ever sent.
function pairQrUri(server as String, code as String) as String
    if Len(code) <> 6 then return ""
    r = CreateObject("roRegex", "^[0-9]{6}$", "")
    if not r.IsMatch(code) then return ""
    s = server
    while Len(s) > 0 and Right(s, 1) = "/"
        s = Left(s, Len(s) - 1)
    end while
    if Len(s) = 0 then return ""
    return s + "/api/pair-qr.png?code=" + code
end function

sub onQrStatus()
    m.qrLabel.visible = (m.qrPoster.loadStatus = "ready")
end sub
sub onChange()
    c = m.top.code
    ' "123456" reads as "123 456" from across a room
    if Len(c) = 6 then c = Left(c, 3) + " " + Right(c, 3)
    m.codeLabel.text = c
    uri = pairQrUri(m.top.server, m.top.code)
    if m.qrPoster.uri <> uri then
        m.qrLabel.visible = false
        m.qrPoster.uri = uri
    end if
    m.howLabel.text = "In the ScreenTinker dashboard (" + m.top.server + "), open Displays → Add display and enter this code."
end sub
