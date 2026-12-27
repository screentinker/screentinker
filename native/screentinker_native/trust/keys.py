"""The public keys this player trusts: emergency, then release (main, spare). Set by ops/set-player-keys.py, never by hand."""
EMERGENCY = """-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEfDtCQjYfsvjoSU3pTfcwfiiyFBWY
GjS31n74SPHZ+TYXFzI9mAnOo6bLyCuwk8kJEvukSX8Vim2NtdogmTPfbw==
-----END PUBLIC KEY-----"""
RELEASE = ("""-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEfidN4ZVr1cwUTIKhFpVzRo62AFgB
A5NZzqCOvBJUrhWGQQWVULjt3bF3k+hA3DxcVOMkSgqmlh/YhFFH/7HQCA==
-----END PUBLIC KEY-----""",
           """-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAENf0iZTHksZHWkj/ezK8+kDax8JPq
wwPFG4CWXjy1GHDKwGrd+gbFLIBqxtWcqLsBVzSve9oQOrwK6OLj3LnXww==
-----END PUBLIC KEY-----""")   # main, spare
