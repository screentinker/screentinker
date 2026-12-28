package com.remotedisplay.player.trust

import android.content.Context
import com.remotedisplay.player.data.ContentCache
import com.remotedisplay.player.data.ServerConfig
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/** The one TrustGuard of this process (the Activity and the service must not each have their own). */
object Trust {
    @Volatile private var guard: TrustGuard? = null
    /** Until the service is up there is no line to the dashboard, but the device's own log must still say it. */
    @Volatile var report: (String) -> Unit = { try { android.util.Log.w("WebSocketService", "signing: $it") } catch (e: Throwable) { /* JVM test */ } }
    /** Blocking on and a download refused: ask for it again soon, not only at the next routine refresh. */
    @Volatile var fetchAgain: () -> Unit = {}

    @Synchronized fun get(context: Context): TrustGuard = guard ?: ServerConfig(context.applicationContext).let { c ->
        TrustGuard({ c.trustState }, { c.trustState = it }, { android.util.Base64.decode(it, android.util.Base64.DEFAULT) }, { report(it) })
            .also { it.noteServer(c.serverUrl); guard = it
                // Before a finished download takes its place in the cache: is it the signed one?
                ContentCache.arrived = { id, rev, f -> fileOk(it, try { JSONObject(c.trustFacts) } catch (e: Throwable) { JSONObject() }, id, rev, f) } }
    }

    /** Where the media really is: it may be on a USB drive or SD card. */
    private fun cacheOf(context: Context) = ContentCache(com.remotedisplay.player.data.MediaStorage.resolve(context.applicationContext).dir, ContentCache.defaultClient())

    private fun history(c: ServerConfig) = try { org.json.JSONArray(c.trustHistory) } catch (e: Throwable) { org.json.JSONArray() }
    /** Taken over by the screen: what a later lock can go back to. */
    fun remember(c: ServerConfig, p: JSONObject, signed: JSONObject?) = try {
        val at = signed?.let { JSONObject(it.getString("m")).optLong("seq", 0) } ?: 0L
        val now = TrustGuard.keepHistory(history(c), if (at > 0) at else System.currentTimeMillis(), TrustGuard.offlineSafe(p, { true }) { true }).toString()
        if (now != c.trustHistory) c.trustHistory = now else Unit
    } catch (e: Throwable) { report("playlist history: ${e.javaClass.simpleName}") }
    /** Their files stay on disk, or there would be nothing to go back to. */
    fun historyFiles(c: ServerConfig): Set<String> = history(c).let { h -> (0 until h.length()).mapNotNull { h.optJSONObject(it)?.optJSONObject("p") } }
        .flatMap { com.remotedisplay.player.data.CacheJanitor.referencedIds(it) }.toSet()

    /** Just locked: from now on, also after a restart, only what is already on this device. */
    fun keepOnlyLocal(context: Context, note: JSONObject): JSONObject {
        val config = ServerConfig(context.applicationContext)
        val cached = TrustGuard.beforeTrouble(history(config), note) ?: try { JSONObject(config.cachedPlaylist) } catch (e: Throwable) { JSONObject() }
        val cache = cacheOf(context)
        val pages = SignedPages.dirOf(context)
        val safe = TrustGuard.offlineSafe(cached, { SignedPages.holds(pages, it) }) { cache.getCachedFile(it) != null }
        config.cachedPlaylist = safe.toString()
        config.cachedOfflinePlan = ""
        return safe
    }

    fun fileOk(g: TrustGuard, facts: JSONObject, id: String, rev: Long, f: File): Boolean {
        val want = facts.optJSONObject(id) ?: return true
        if (rev > 0 && want.optLong("rev", 0) > 0 && rev != want.optLong("rev", 0)) return true     // asked for by an earlier playlist
        if (matches(f, want.optString("sha256", ""), Long.MAX_VALUE) != false) return true
        report((if (g.enforce) "REFUSED" else "would refuse") + " this download, it is not the signed file: $id")
        g.refused((if (g.enforce) "REFUSED" else "would refuse") + " this download")
        if (g.enforce) fetchAgain()
        return !g.enforce
    }

    @Volatile private var verified: String? = null

    /** The background service must not contact the server before this process has verified. */
    fun mustVerifyFirst(context: Context) = verified == null && get(context).lockable

    /** Once per process; whoever comes second waits for the same answer. */
    fun beforePlaying(context: Context): String = verified ?: synchronized(this) { verified ?: (try { verify(context) } catch (e: Throwable) { "failed (${e.javaClass.simpleName})" }).also { verified = it } }

    private fun verify(context: Context): String {
        val g = get(context); val config = ServerConfig(context.applicationContext); val cache = cacheOf(context)
        val facts = try { JSONObject(config.trustFacts) } catch (e: Throwable) { JSONObject() }
        // A lock service that never answered this screen is not waited for: LockWatch asks it right after.
        return beforePlaying(g, if (g.heard) TrustKeys.LOCK_URLS else emptyList(), facts, { cache.getCachedFile(it) }, revOf = { cache.revOf(it) }, onWrong = { cache.deleteContent(it) }) { if (g.onNote(it) == "lock") keepOnlyLocal(context, it) }
    }

    /**
     * The "Verifying" step: hear about a lock and check the saved files BEFORE anything plays. Bounded: no
     * internet must never mean a blank screen, so when time is up the last good content plays.
     */
    fun beforePlaying(g: TrustGuard, url: String, facts: JSONObject, file: (String) -> File?, limitMs: Long = 8000, onNote: (JSONObject) -> Unit) =
        beforePlaying(g, listOf(url), facts, file, limitMs, onNote = onNote)
    fun beforePlaying(g: TrustGuard, ours: List<String>, facts: JSONObject, file: (String) -> File?, limitMs: Long = 8000, revOf: (File) -> Long = { 0L }, onWrong: (String) -> Unit = {}, onNote: (JSONObject) -> Unit): String {
        val end = System.nanoTime() + limitMs * 1_000_000
        var line = "self-hosted"
        val urls = g.lockUrls(ours)
        if (urls.isNotEmpty()) {
            // Each on its own thread: a name lookup has no timeout of its own.
            val said = java.util.concurrent.LinkedBlockingQueue<String>()
            for (url in urls) Thread {
                var line = "sent too many notes"
                try {
                    for (i in 0 until 6) {                                // at most: key cancelled, everyone, this customer
                        val c = URL("$url/v1/note?after=${g.serial}&d=&org=${g.org}&oafter=${g.orgSerial}&r=${if (g.retired) 1 else 0}&now=1&t=${System.nanoTime()}").openConnection() as HttpURLConnection
                        try {
                            c.connectTimeout = 3000; c.readTimeout = 3000; c.instanceFollowRedirects = false
                            if (c.responseCode == 204) { g.answered(); line = "reached"; break }
                            if (c.responseCode != 200) { line = "answered ${c.responseCode}"; break }
                            val before = g.mark
                            onNote(JSONObject(c.inputStream.reader().use { it.readText() }.take(8192)))
                            if (g.mark == before) { line = "sent a note that changed nothing"; break }
                        } finally { c.disconnect() }
                    }
                } catch (e: Throwable) { line = "not reachable (${e.javaClass.simpleName})" }
                said.put(line)
            }.apply { isDaemon = true; start() }
            line = "not reachable (too slow)"
            var left = System.nanoTime() + limitMs * 600_000
            for (i in urls.indices) {
                val one = said.poll(maxOf(0L, left - System.nanoTime()), java.util.concurrent.TimeUnit.NANOSECONDS) ?: break
                if (line != "reached") line = one
                if (one == "reached") left = minOf(left, System.nanoTime() + 1_000_000_000)      // the other address gets one more second, not the whole wait
            }
        }
        var wrong = 0; var late = 0
        for (id in facts.keys()) {
            val f = file(id) ?: continue
            val rev = facts.optJSONObject(id)?.optLong("rev", 0) ?: 0; val have = revOf(f)
            if (rev > 0 && have > 0 && have != rev) continue                 // an earlier version, checked when it arrived
            when (matches(f, facts.optJSONObject(id)?.optString("sha256", "") ?: "", end)) { null -> late++; false -> { wrong++; g.refused((if (g.enforce) "REFUSED" else "would refuse") + " this file"); report((if (g.enforce) "REFUSED" else "would refuse") + " this file, it is not the signed one: $id"); if (g.enforce) onWrong(id) }; else -> {} }
        }
        return "lock service $line, $wrong wrong file(s), $late not checked in time"
    }

    /** Null = no time left. */
    private fun matches(f: File, sha: String, end: Long): Boolean? = try {
        val h = MessageDigest.getInstance("SHA-256"); val b = ByteArray(1 shl 20); var out: Boolean? = false
        f.inputStream().use { s -> while (true) { if (end != Long.MAX_VALUE && System.nanoTime() >= end) { out = null; break }; val n = s.read(b); if (n < 0) break; h.update(b, 0, n) } }
        if (out == null) null else h.digest().joinToString("") { "%02x".format(it) } == sha
    } catch (e: java.io.IOException) { true }                            // cleared meanwhile: it will be fetched again
}
