"""ECDSA P-256 / SHA-256 VERIFY in plain Python, so neither the player nor the root helper needs a crypto
package. Verification handles only public values, so it does not have to be constant-time. Never sign here."""
import base64
import hashlib

P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff
N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551
B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b
G = (0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296,
     0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5)
SPKI = bytes.fromhex("3059301306072a8648ce3d020106082a8648ce3d03010703420004")


def _dbl(p):
    x, y, z = p
    if not z:
        return p
    d = z * z % P
    g = y * y % P
    b = x * g % P
    a = 3 * (x - d) * (x + d) % P
    x3 = (a * a - 8 * b) % P
    return x3, (a * (4 * b - x3) - 8 * g * g) % P, 2 * y * z % P


def _add(p, q):
    if not p[2]:
        return q
    if not q[2]:
        return p
    x1, y1, z1 = p
    x2, y2, z2 = q
    a, b = z1 * z1 % P, z2 * z2 % P
    u1, u2 = x1 * b % P, x2 * a % P
    s1, s2 = y1 * z2 * b % P, y2 * z1 * a % P
    h, r = (u2 - u1) % P, (s2 - s1) % P
    if not h:
        return _dbl(p) if not r else (1, 1, 0)
    hh = h * h % P
    hhh, v = h * hh % P, u1 * hh % P
    x3 = (r * r - hhh - 2 * v) % P
    return x3, (r * (v - x3) - s1 * hhh) % P, h * z1 * z2 % P


def load(pem):
    """(x, y) from a P-256 public key in PEM, or ValueError. The point must be on the curve."""
    der = base64.b64decode("".join(line for line in pem.strip().splitlines() if "-----" not in line), validate=True)
    if len(der) != 91 or not der.startswith(SPKI):
        raise ValueError("not a P-256 public key")
    x, y = int.from_bytes(der[27:59], "big"), int.from_bytes(der[59:], "big")
    if x >= P or y >= P or (y * y - (x * x * x - 3 * x + B)) % P:
        raise ValueError("point is not on the curve")
    return x, y


def key_id(pem):
    x, y = load(pem)
    return hashlib.sha256(SPKI + x.to_bytes(32, "big") + y.to_bytes(32, "big")).hexdigest()[:16]


def verify(label, text, sig_b64, pem):
    """True only for a good signature over label + text. Never raises."""
    try:
        q = load(pem)
        sig = base64.b64decode(sig_b64, validate=True)
        r, s = int.from_bytes(sig[:32], "big"), int.from_bytes(sig[32:], "big")
        if len(sig) != 64 or not 0 < r < N or not 0 < s < N:
            return False
        e = int.from_bytes(hashlib.sha256((label + text).encode("utf-8")).digest(), "big")
        w = pow(s, -1, N)
        u1, u2 = e * w % N, r * w % N
        g, k = (*G, 1), (*q, 1)
        both, acc = _add(g, k), (1, 1, 0)
        for i in range(max(u1.bit_length(), u2.bit_length()) - 1, -1, -1):
            acc = _dbl(acc)
            a, b = u1 >> i & 1, u2 >> i & 1
            if a or b:
                acc = _add(acc, both if a and b else g if a else k)
        if not acc[2]:
            return False
        zi = pow(acc[2], -1, P)
        return acc[0] * zi * zi % P % N == r
    except (ValueError, TypeError, AttributeError):
        return False
