package com.remotedisplay.player.trust

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.random.Random

/** The player's own line to the lock service, separate from its server. One per address (`slot`). A self-hosted
 *  screen contacts nobody but its own owner's address. */
class LockWatch(private val guard: TrustGuard, private val ours: List<String>, private val slot: Int, private val onNote: (JSONObject) -> Unit) {
    constructor(guard: TrustGuard, url: String, onNote: (JSONObject) -> Unit) : this(guard, listOf(url), 0, onNote)
    @Volatile private var stop = false
    @Volatile private var kicked = false
    @Volatile private var conn: HttpURLConnection? = null
    private val me = "%016x".format(Random.nextLong())   // counts screens, does not name them
    private val thread = Thread({ loop() }, "lock-watch").apply { isDaemon = true }
    fun start() = thread.start()
    fun stop() { stop = true; thread.interrupt() }

    /** The screen just learned which customer it belongs to: ask again now, do not wait for the held request. */
    fun kick() { kicked = true; val c = conn; Thread { try { c?.disconnect() } catch (e: Throwable) { } }.start() }

    private fun loop() {
        var wait = 30_000L
        var told = Long.MIN_VALUE                         // refusals up to here have been reported on this line
        while (!stop) try {
            val url = guard.lockUrls(ours).getOrNull(slot)
            if (url == null) { Thread.sleep(5_000); continue }
            kicked = false
            val asked = System.nanoTime() / 1_000_000; val bad = guard.bad(told)
            val c = URL("$url/v1/note?after=${guard.serial}&d=$me&org=${guard.org}&oafter=${guard.orgSerial}&r=${if (guard.retired) 1 else 0}${if (bad.isEmpty()) "" else "&bad=$bad"}&t=${System.nanoTime()}").openConnection() as HttpURLConnection
            conn = c
            try {
                c.connectTimeout = 15_000; c.readTimeout = 90_000; c.instanceFollowRedirects = false
                when (c.responseCode) {
                    200 -> {
                        val buf = CharArray(8192); var n = 0
                        c.inputStream.reader().use { r -> while (n < buf.size) { val k = r.read(buf, n, buf.size - n); if (k < 0) break; n += k } }
                        val before = guard.mark
                        onNote(JSONObject(String(buf, 0, n)))
                        if (guard.mark == before) throw IllegalStateException("a note that changed nothing")
                    }
                    204 -> Thread.sleep(((c.getHeaderField("Retry-After") ?: "0").toLongOrNull() ?: 0L).coerceIn(0, 300) * 1000)
                    else -> throw IllegalStateException("HTTP")
                }
                wait = 30_000L; told = asked; guard.answered()
            } finally { conn = null; c.disconnect() }
        } catch (e: InterruptedException) { return } catch (e: Throwable) {
            if (kicked) continue
            try { Thread.sleep((wait * Random.nextDouble(0.5, 1.5)).toLong()) } catch (i: InterruptedException) { return }
            wait = (wait * 2).coerceAtMost(300_000L)
        }
    }
}
