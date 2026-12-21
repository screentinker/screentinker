import QtQuick
import QtQuick.Window

// Root of the native player. Python (ui/stage.py, context property `stage`) owns all decisions;
// this file only lays out surfaces and forwards events. Layer order, bottom to top:
//   content stage (rotated / wall-cropped, with the kiosk page and the #1006 attract loop)  ->  trigger overlay  ->  PiP  ->  talk video
//   ->  window-brightness dim  ->  screen-off blank  ->  status / pairing screen  ->  PIN / exit menu
Window {
    id: win
    visible: true
    // Windowed/development size; production runs showFullScreen() and takes the display's size.
    width: 1280
    height: 720
    color: "black"
    title: "ScreenTinker"
    flags: Qt.Window | Qt.FramelessWindowHint

    // Mouse moves for the idle pointer (ui/idle_cursor.py). Passive: it never takes an event from
    // the content, a zone's web page or a fisheye camera's drag. ⚠️ Qt Quick re-sends a hover every
    // time the scene changes under a still mouse (a ticker, a video), so the position goes along and
    // only a real move counts; otherwise the pointer never hides.
    HoverHandler {
        enabled: idleCursor !== null
        onPointChanged: idleCursor.moved(point.scenePosition.x, point.scenePosition.y)
    }

    property var surfaces: ({})
    function registerSurface(sid, s) { surfaces[sid] = s }
    function unregisterSurface(sid, s) { if (surfaces[sid] === s) delete surfaces[sid] }

    Connections {
        target: stage
        function onShowItem(sid, item) { var s = win.surfaces[sid]; if (s) s.show(item); else stage.slotEvent(sid, item.token, "failed", "no surface " + sid) }
        function onPrepareItem(sid, item) { var s = win.surfaces[sid]; if (s) s.prepare(item) }
        function onClearSurface(sid) { var s = win.surfaces[sid]; if (s) s.clear() }
        function onControl(sid, cmd) { var s = win.surfaces[sid]; if (s) s.control(cmd) }
        // #1281: the WebView2 page of an "external" slot has loaded (ui/webview2_host.py).
        function onExternalReady(sid, token) { var s = win.surfaces[sid]; if (s) s.externalReady(token) }
    }

    // ---- content stage --------------------------------------------------------------------
    Item {
        id: viewport
        anchors.fill: parent
        clip: true

        // Rotation: portrait content on a landscape panel is laid out in a swapped box, then turned
        // about its centre. Everything inside is in content coordinates.
        Item {
            id: rotor
            readonly property bool swapped: stage.rotation === 90 || stage.rotation === 270
            width: swapped ? viewport.height : viewport.width
            height: swapped ? viewport.width : viewport.height
            anchors.centerIn: parent
            rotation: stage.rotation
            clip: true

        Item {
            id: stageRoot
            // Video wall (Android applyWallTransform parity): the content box is the WHOLE wall
            // (player_rect), sized and offset so this panel's own rectangle (screen_rect) fills the
            // rotor; the rotor's clip shows only that tile. stage.wall carries the fractions
            // cw = p.w/s.w, ch = p.h/s.h, ox = (p.x-s.x)/s.w, oy = (p.y-s.y)/s.h. The per-panel mount
            // rotation arrives as stage.rotation, which the rotor applies.
            readonly property var wall: stage.wall
            width: wall ? rotor.width * wall.cw : rotor.width
            height: wall ? rotor.height * wall.ch : rotor.height
            x: wall ? rotor.width * wall.ox : 0
            y: wall ? rotor.height * wall.oy : 0

            Rectangle { anchors.fill: parent; color: stage.background }

            Surface {
                id: mainSurface
                surfaceId: "main"
                anchors.fill: parent
                visible: stage.layoutMode !== "zones"
                volume: stage.volume
                forceMute: stage.muted
                Component.onCompleted: win.registerSurface("main", mainSurface)
            }

            Repeater {
                model: stage.layoutMode === "zones" ? stage.zones : []
                delegate: Surface {
                    required property var modelData
                    surfaceId: "zone:" + modelData.id
                    x: stageRoot.width * modelData.x / 100
                    y: stageRoot.height * modelData.y / 100
                    width: stageRoot.width * modelData.w / 100
                    height: stageRoot.height * modelData.h / 100
                    z: modelData.z
                    fill: modelData.bg || ""
                    volume: stage.volume
                    forceMute: stage.muted
                    Component.onCompleted: win.registerSurface(surfaceId, this)
                    Component.onDestruction: win.unregisterSurface(surfaceId, this)
                }
            }

            // #473 interactive web page: above the playback surface, inside the rotor so the
            // orientation applies. Fullscreen single-layout only (ui/kiosk.py + the engine decide).
            KioskLayer { anchors.fill: parent }

            // #1006 idle attract loop (ui/attract.py): its playlist over the closed kiosk page, and a
            // catcher above it that takes the waking touch. The catcher stays up until the finger
            // lifts plus a short shield (stage.attractShield), so that touch never reaches the kiosk
            // home underneath. A plain MouseArea on this item only: no application-wide filter.
            Surface {
                id: attractSurface
                surfaceId: "attract"
                anchors.fill: parent
                visible: stage.attractVisible
                volume: stage.volume
                forceMute: stage.muted
                Component.onCompleted: win.registerSurface("attract", attractSurface)
            }
            MouseArea {
                anchors.fill: parent
                visible: stage.attractVisible || stage.attractShield
                enabled: visible
                preventStealing: true
                onPressed: function (mouse) { mouse.accepted = true; stage.attractPressed() }
                onReleased: stage.attractReleased()
                onCanceled: stage.attractReleased()
                onWheel: function (wheel) { wheel.accepted = true }
            }
            // A keyboard or remote key wakes it too. Keys reach this item only while it holds focus
            // (taken when the loop shows); still no application-wide filter. Every key goes to the
            // settings menu first, so Esc-Esc and the PIN digits keep working; what it does not take
            // wakes the loop. If focus moves away mid-key (the remounted kiosk page takes it), the
            // release would never arrive here, so losing focus counts as the release.
            Item {
                id: attractKeys
                anchors.fill: parent
                visible: stage.attractVisible || stage.attractShield
                enabled: visible
                Keys.forwardTo: [settingsMenu]
                onVisibleChanged: if (visible && stage.attractVisible) forceActiveFocus()
                onActiveFocusChanged: if (!activeFocus && stage.attractShield) stage.attractReleased()
                Keys.onPressed: function (ev) {
                    if (ev.key === Qt.Key_Escape) return
                    ev.accepted = true
                    if (!ev.isAutoRepeat) stage.attractPressed()
                }
                Keys.onReleased: function (ev) {
                    if (ev.key === Qt.Key_Escape) return
                    ev.accepted = true
                    if (!ev.isAutoRepeat) stage.attractReleased()
                }
            }
        }
        }
    }

    // ---- trigger overlay (a LAN-fired interrupt covers the whole screen) --------------------
    Surface {
        id: triggerSurface
        surfaceId: "trigger"
        anchors.fill: parent
        visible: stage.triggerVisible
        volume: stage.volume
        forceMute: stage.blank
        Component.onCompleted: win.registerSurface("trigger", triggerSurface)
    }

    PipLayer { anchors.fill: parent }

    // The WebRTC layer (Talk's webcam, a 3.0 screen share) and the meeting-room code turn with the
    // panel like the content does, so a portrait-mounted screen shows them upright. They draw above
    // the trigger overlay, so each hides its share while stage.triggerVisible (#845).
    Item {
        readonly property bool swapped: stage.rotation === 90 || stage.rotation === 270
        width: swapped ? parent.height : parent.width
        height: swapped ? parent.width : parent.height
        anchors.centerIn: parent
        rotation: stage.rotation

        ShareCode { anchors.fill: parent }
        TalkVideo { anchors.fill: parent }
        // #964: on top of everything above, so the name reads over a share or a trigger too.
        Identify { anchors.fill: parent }
    }

    // ---- window brightness (set_brightness): Android dims the window; we dim with black ----
    Rectangle {
        anchors.fill: parent
        color: "black"
        opacity: stage.dim
        visible: opacity > 0
    }

    // ---- screen off: whatever the hardware did, nothing may stay visible ------------------
    Rectangle {
        anchors.fill: parent
        color: "black"
        visible: stage.blank
    }

    // ---- audience counting is on (system/audience.py): a small camera icon, top right as the
    // audience sees it (so inside the same rotation as the content), drawn — no image asset ----
    Item {
        readonly property bool swapped: stage.rotation === 90 || stage.rotation === 270
        width: swapped ? parent.height : parent.width
        height: swapped ? parent.width : parent.height
        anchors.centerIn: parent
        rotation: stage.rotation
        visible: stage.audienceIndicator

        Item {
            readonly property real u: Math.max(20, Math.min(parent.width, parent.height) * 0.028)
            width: u * 1.4; height: u
            anchors.top: parent.top; anchors.right: parent.right
            anchors.margins: u * 0.5
            opacity: 0.55
            Rectangle {   // body
                anchors.bottom: parent.bottom
                width: parent.width; height: parent.height * 0.78
                radius: parent.height * 0.14
                color: "white"
            }
            Rectangle {   // viewfinder bump
                x: parent.width * 0.32; width: parent.width * 0.36; height: parent.height * 0.3
                radius: height * 0.3
                color: "white"
            }
            Rectangle {   // lens
                width: parent.height * 0.48; height: width; radius: width / 2
                x: (parent.width - width) / 2; y: parent.height * 0.22 + (parent.height * 0.78 - height) / 2
                color: "black"
                Rectangle { anchors.centerIn: parent; width: parent.width * 0.55; height: width; radius: width / 2; color: "white" }
            }
        }
    }

    StatusScreen { anchors.fill: parent; visible: stage.statusVisible }

    SettingsMenu { id: settingsMenu; anchors.fill: parent }
    // Closed over a running attract loop (Esc-Esc opened it there): give the loop's key catcher its
    // focus back, or a remote key could no longer wake it. A Connections, not a second
    // onStageNoChanged on the instance: SettingsMenu's own handler must keep running.
    Connections {
        target: settingsMenu
        function onStageNoChanged() { if (settingsMenu.stageNo === 0 && stage.attractVisible) attractKeys.forceActiveFocus() }
    }

    Toast { anchors.left: parent.left; anchors.bottom: parent.bottom; anchors.margins: 24 }
}
