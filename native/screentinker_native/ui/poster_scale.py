"""Scale a downloaded slide-video still to this screen (player/video_poster.py), with Qt.

QImageReader decodes a JPEG already reduced (the decoder's own scaling), so a 4K still is never held
whole. Called from a worker thread (player/cache.py DownloadCoordinator.ensure_poster): QImageReader,
QImage and QImageWriter are safe off the GUI thread. Kept out of app.py so it is tested alone
(tests/test_video_poster.py).
"""
import logging
import os

from PySide6.QtCore import QSize
from PySide6.QtGui import QImageReader, QImageWriter

from ..player import video_poster as VP

log = logging.getLogger("poster")

JPEG_QUALITY = 90


def scale_poster(src, out, screen_long, screen_short):
    """Write `src` scaled to cover a screen of these sides (never enlarged) as JPEG to `out`.
    False on any failure; the slide then has no poster."""
    reader = QImageReader(src)
    reader.setAutoTransform(True)
    size = reader.size()
    target = VP.target_size(size.width(), size.height(), screen_long, screen_short)
    if not target:
        return False
    reader.setScaledSize(QSize(target[0], target[1]))
    img = reader.read()
    if img.isNull():
        log.warning("poster %s: %s", os.path.basename(src), reader.errorString())
        return False
    writer = QImageWriter(out, b"jpeg")
    writer.setQuality(JPEG_QUALITY)
    return bool(writer.write(img))
