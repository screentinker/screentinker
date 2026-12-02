import QtQuick

// Pairing / waiting / offline status. Shown only when there is nothing better on screen: the
// controller never covers playing content with it (Android's screen-resilience rule).
Rectangle {
    id: root
    color: "#0b0f19"

    Column {
        anchors.centerIn: parent
        spacing: root.height * 0.03
        width: root.width * 0.8

        Text {
            width: parent.width
            horizontalAlignment: Text.AlignHCenter
            color: "#8aa4ff"
            font.pixelSize: Math.max(18, root.height * 0.035)
            font.weight: Font.DemiBold
            text: "ScreenTinker"
        }
        Text {
            width: parent.width
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.WordWrap
            color: "white"
            font.pixelSize: Math.max(20, root.height * 0.045)
            text: stage.statusTitle
        }
        Text {
            visible: stage.pairingCode !== ""
            width: parent.width
            horizontalAlignment: Text.AlignHCenter
            color: "white"
            font.pixelSize: Math.max(48, root.height * 0.16)
            font.letterSpacing: root.height * 0.02
            font.family: "monospace"
            font.weight: Font.Bold
            text: stage.pairingCode
        }
        // #962: a QR of the dashboard deep link for this code; scanning opens the pair dialog with
        // it filled in (the person confirms there). Rows of '0'/'1' joined by '\n' (logic/pair_link.py),
        // drawn on a Canvas like Identify.qml. Empty (older server, no public address) hides it.
        Canvas {
            id: pairQr
            objectName: "pairQr"
            visible: stage.pairingCode !== "" && stage.pairingQr !== ""
            anchors.horizontalCenter: parent.horizontalCenter
            width: Math.min(root.width, root.height) * 0.26
            height: width
            renderStrategy: Canvas.Immediate
            onPaint: {
                var ctx = getContext("2d");
                ctx.reset();
                var rows = stage.pairingQr === "" ? [] : stage.pairingQr.split("\n");
                var n = rows.length;
                ctx.fillStyle = "white";
                ctx.fillRect(0, 0, width, height);
                if (n === 0) return;
                var quiet = 4;
                var cell = Math.floor(width / (n + quiet * 2));
                if (cell < 1) cell = 1;
                var off = Math.floor((width - cell * n) / 2);
                ctx.fillStyle = "black";
                for (var y = 0; y < n; y++) {
                    var row = rows[y];
                    for (var x = 0; x < row.length; x++) {
                        if (row.charAt(x) === "1") ctx.fillRect(off + x * cell, off + y * cell, cell, cell);
                    }
                }
            }
            Connections {
                target: stage
                function onPairingQrChanged() { pairQr.requestPaint(); }
            }
            onWidthChanged: requestPaint()
        }
        Text {
            visible: pairQr.visible
            width: parent.width
            horizontalAlignment: Text.AlignHCenter
            color: "#c7cede"
            font.pixelSize: Math.max(14, root.height * 0.024)
            text: "Or scan with your phone to pair"
        }
        Text {
            width: parent.width
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.WordWrap
            color: "#c7cede"
            font.pixelSize: Math.max(14, root.height * 0.028)
            text: stage.statusDetail
        }
    }

    Text {
        anchors.bottom: parent.bottom
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottomMargin: root.height * 0.03
        color: "#6b7385"
        font.pixelSize: Math.max(12, root.height * 0.02)
        text: stage.footer
    }
}
