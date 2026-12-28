' The PUBLIC keys and lock addresses this player trusts. Set by ops/set-player-keys.py, never by hand.

function ST_TrustKeys() as object
    return {
        emergency: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEfDtCQjYfsvjoSU3pTfcwfiiyFBWYGjS31n74SPHZ+TYXFzI9mAnOo6bLyCuwk8kJEvukSX8Vim2NtdogmTPfbw==",
        ' main, spare
        release: ["MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEfidN4ZVr1cwUTIKhFpVzRo62AFgBA5NZzqCOvBJUrhWGQQWVULjt3bF3k+hA3DxcVOMkSgqmlh/YhFFH/7HQCA==",
            "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAENf0iZTHksZHWkj/ezK8+kDax8JPqwwPFG4CWXjy1GHDKwGrd+gbFLIBqxtWcqLsBVzSve9oQOrwK6OLj3LnXww=="],
        ' Asked side by side, so one that is down, or keeps quiet, cannot hide a lock.
        lockUrls: ["https://lock.screentinker.com", "https://lock.bytetinker.com"]
    }
end function
