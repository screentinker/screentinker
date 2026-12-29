"""Reads the two QR codes of a printed key page from a phone photo; writes the encrypted key to stdout. Needs OpenCV and zbarimg."""
import base64, subprocess, sys
import cv2

g = cv2.imread(sys.argv[1], cv2.IMREAD_GRAYSCALE)
if g is None:
    sys.exit("not a picture")
got = {}


def take(texts):
    for t in texts:
        if t[:2] in ("1:", "2:"):
            got.setdefault(t[0], t[2:].strip())


def zbar(im):
    png = cv2.imencode(".png", im)[1].tobytes()
    return subprocess.run(["zbarimg", "-q", "--raw", "png:-"], input=png, capture_output=True).stdout.decode(errors="replace").split("\n")


for s in (1, .75, .6, .5, .4, .33, .28, .22):
    im = cv2.resize(g, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    h, w = im.shape
    flat = cv2.adaptiveThreshold(cv2.GaussianBlur(im, (3, 3), 0), 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, max(31, int(w / 12) | 1), 8)
    for v in (im, flat):
        for part in (v, v[:, :w * 55 // 100], v[:, w * 45 // 100:], v[:h * 55 // 100], v[h * 45 // 100:]):
            take(zbar(part))
            if len(got) == 2:
                break
        if len(got) < 2:
            try:
                ok, texts, _, _ = cv2.QRCodeDetector().detectAndDecodeMulti(v)
                take(texts if ok else [])
            except cv2.error:
                pass
        if len(got) == 2:
            try:
                sys.stdout.buffer.write(base64.b64decode(got["1"] + got["2"], validate=True))
            except ValueError:
                sys.exit("the codes are damaged")
            sys.exit(0)
sys.exit("codes found: %s of 1 and 2" % (", ".join(sorted(got)) or "none"))
