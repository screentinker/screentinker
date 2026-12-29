package com.remotedisplay.player.trust

/** The public keys this player trusts: P-256 (SPKI, base64). Set by ops/set-player-keys.py, never by hand. */
object TrustKeys {
    const val EMERGENCY = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEfDtCQjYfsvjoSU3pTfcwfiiyFBWYGjS31n74SPHZ+TYXFzI9mAnOo6bLyCuwk8kJEvukSX8Vim2NtdogmTPfbw=="
    val RELEASE = listOf("MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEfidN4ZVr1cwUTIKhFpVzRo62AFgBA5NZzqCOvBJUrhWGQQWVULjt3bF3k+hA3DxcVOMkSgqmlh/YhFFH/7HQCA==",
        "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAENf0iZTHksZHWkj/ezK8+kDax8JPqwwPFG4CWXjy1GHDKwGrd+gbFLIBqxtWcqLsBVzSve9oQOrwK6OLj3LnXww==") // main, spare
    /** Asked side by side, so one domain, provider or relay that is down, or keeps quiet, cannot hide a lock. Placeholders: nothing answers yet. */
    val LOCK_URLS = listOf("https://lock.screentinker.com", "https://lock.bytetinker.com")
}
