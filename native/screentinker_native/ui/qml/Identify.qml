import QtQuick

// #964: the Identify overlay. The screen's name, large, and a QR code to its dashboard page, over
// the content for a few seconds (app._cmd_identify sets the stage properties and clears them). It
// draws above playback and never touches it. The QR arrives as rows of '0'/'1' joined by '\n'
// (logic/identify.py) and is drawn on a Canvas, so nothing here fetches or decodes anything.
Item {
    id: root
    readonly property bool shown: stage.identifyName !== ""
    visible: shown
    readonly property real shortSide: Math.max(1, Math.min(width, height))

    Rectangle {
        anchors.fill: parent
        color: "#c7000000"
    }

    Column {
        anchors.centerIn: parent
        spacing: root.shortSide * 0.03
        width: parent.width * 0.92

        Text {
            width: parent.width
            text: stage.identifyName
            textFormat: Text.PlainText          // the name is the operator's, never markup
            color: "white"
            font.pixelSize: root.shortSide * 0.12
            font.bold: true
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.WrapAtWordBoundaryOrAnywhere
            style: Text.Raised
            styleColor: "#99000000"
        }

        Canvas {
            id: qr
            visible: stage.identifyQr !== ""
            anchors.horizontalCenter: parent.horizontalCenter
            width: root.shortSide * 0.3
            height: width
            renderStrategy: Canvas.Immediate
            onPaint: {
                var ctx = getContext("2d");
                ctx.reset();
                var rows = stage.identifyQr === "" ? [] : stage.identifyQr.split("\n");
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
                function onIdentifyQrChanged() { qr.requestPaint(); }
            }
            onWidthChanged: requestPaint()
        }

        Text {
            visible: stage.identifyQr !== ""
            width: parent.width
            text: "Scan to open this screen in the dashboard"
            color: "#d9ffffff"
            font.pixelSize: Math.max(14, root.shortSide * 0.028)
            horizontalAlignment: Text.AlignHCenter
        }
    }
}
