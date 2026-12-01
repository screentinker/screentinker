"""The `st-slide` URL scheme: a held slide's page, fonts and media, answered from disk (#969).

player/slide_cache.py decides what each URL gets; this is only the Qt end of it.

  * register() must run before QtWebEngineQuick.initialize() (Qt reads the scheme list once).
  * install(resolver) puts the handler on the default profile, the one every Slot's WebEngineView
    uses. The kiosk's per-session profiles never show slides and do not get it.

Measured on QtWebEngine 6.8.3 (Chromium 122): a reply with the WHOLE file honours the request's
Range itself (206, Content-Range, the right bytes), so a video seeks and a clip whose moov atom sits
at the end plays; job.redirect() to the server works for a file that is not held yet.

Flags: CorsEnabled only, so the page's own font requests (CORS mode, same origin) are allowed. NOT
SecureScheme: a secure page would have a media redirect to an http:// server upgraded to https and
fail, and nothing on a slide needs a secure context. No LocalAccessAllowed: the page cannot read
file:// — every byte it gets is one resolve() chose.
"""

import logging

from PySide6.QtCore import QBuffer, QByteArray, QFile, QIODevice, QUrl
from PySide6.QtWebEngineCore import QWebEngineUrlRequestJob, QWebEngineUrlScheme, QWebEngineUrlSchemeHandler

from ..player import slide_cache

log = logging.getLogger("slides")


def register():
    s = QWebEngineUrlScheme(slide_cache.SCHEME.encode())
    s.setSyntax(QWebEngineUrlScheme.Syntax.Host)
    s.setFlags(QWebEngineUrlScheme.Flag.CorsEnabled)
    QWebEngineUrlScheme.registerScheme(s)


class SlideSchemeHandler(QWebEngineUrlSchemeHandler):
    def __init__(self, resolver, parent=None):
        super().__init__(parent)
        self._resolve = resolver           # full URL string -> slide_cache.resolve() result

    def requestStarted(self, job):
        url = job.requestUrl().toString(QUrl.ComponentFormattingOption.FullyEncoded)
        if bytes(job.requestMethod()).upper() != b"GET":
            job.fail(QWebEngineUrlRequestJob.Error.RequestDenied)
            return
        try:
            what = self._resolve(url)
        except Exception:
            log.exception("st-slide %s", url)
            what = ("fail", "error")
        if what[0] == "file":
            f = QFile(what[1], job)          # owned by the job: closed and freed with it
            if not f.open(QIODevice.OpenModeFlag.ReadOnly):
                job.fail(QWebEngineUrlRequestJob.Error.UrlNotFound)
                return
            job.reply(what[2].encode(), f)
        elif what[0] == "data":
            buf = QBuffer(job)               # owned by the job, like the QFile above
            buf.setData(QByteArray(what[1]))
            buf.open(QIODevice.OpenModeFlag.ReadOnly)
            job.reply(what[2].encode(), buf)
        elif what[0] == "redirect":
            job.redirect(QUrl(what[1]))
        else:
            log.info("st-slide %s: %s", url, what[1])
            job.fail(QWebEngineUrlRequestJob.Error.UrlNotFound)


def install(resolver):
    from PySide6.QtWebEngineQuick import QQuickWebEngineProfile
    h = SlideSchemeHandler(resolver)
    QQuickWebEngineProfile.defaultProfile().installUrlSchemeHandler(slide_cache.SCHEME.encode(), h)
    return h                                 # the caller keeps it alive
