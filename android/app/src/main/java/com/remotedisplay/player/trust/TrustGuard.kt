package com.remotedisplay.player.trust

import org.json.JSONArray
import org.json.JSONObject
import java.math.BigInteger
import java.net.URI
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.PublicKey
import java.security.Signature
import java.security.spec.X509EncodedKeySpec

/**
 * Does this screen still trust its server? The Kotlin twin of
 * native/screentinker_native/trust/guard.py, same rules: playlist signatures are report only
 * until a good one says `enforce` (then what is not signed is refused and the last good content plays on), and a note
 * signed by the owner's emergency key makes the screen ignore the server until a signed all-clear.
 * Uses only what Android 6 ships (SHA256withECDSA). No Android classes, so it is tested on the JVM.
 */
class TrustGuard(
    private val load: () -> String,
    private val store: (String) -> Unit,
    private val decode: (String) -> ByteArray,
    private val report: (String) -> Unit = {},
    private val emergency: String = TrustKeys.EMERGENCY,
    private val release: List<String> = TrustKeys.RELEASE,
) {
    private var s: JSONObject = try { JSONObject(load().ifEmpty { "{}" }) } catch (e: Throwable) { JSONObject() }
    private val said = HashSet<String>()
    private var lastPayload: JSONObject? = null
    /** The signed file fingerprints of the last good playlist. */
    @Volatile var facts: JSONObject? = null
        private set

    @get:Synchronized val locked: Boolean get() = s.optString("locked", "").isNotEmpty() || s.optString("org_locked", "").isNotEmpty()
    @get:Synchronized val serial: Long get() = s.optLong("serial", 0)
    @get:Synchronized val hosted: Boolean get() = s.optBoolean("hosted", false)
    /** Which customer this screen belongs to, from the last good SIGNED playlist. Never the server's word. */
    @get:Synchronized val org: String get() = s.optString("org", "")
    @get:Synchronized val orgSerial: Long get() = if (s.optString("org_serial_for", "") == org) s.optLong("org_serial", 0) else 0
    @get:Synchronized val retired: Boolean get() = s.has("retired")
    @get:Synchronized val mark: String get() = "$serial/$org/$orgSerial/$retired"
    private fun liveKeys() = if (retired) release.drop(1) else release
    /** Only the SPARE release key can cancel the main one, so a thief with the main key cannot cancel the spare. */
    private fun cancelsMain(m: String, sig: String): Boolean = release.size > 1 && verify(NOTE, m, sig, release.last()) &&
        try { JSONObject(m).let { it.optString("type", "") == "retire-release" && it.optString("key", "") == keyId(release[0]) } } catch (e: Throwable) { false }
    private fun save() = store(s.toString())
    /** What was refused: code -> how often, first time, last time. For the lock service, which tells the owner: a hacked server would
     *  keep it quiet. Only what kind and how often: playlist/widget/file/move/command, unsigned/signature wrong, refused/only reported. */
    private val badOnes = java.util.TreeMap<String, LongArray>()
    fun refused(msg: String) {
        val no = Regex("^(REFUSED|would refuse) (?:this (playlist|file|download)|(widget|move)\\b)?").find(msg) ?: return
        val kind = when (no.groupValues[2] + no.groupValues[3]) { "playlist" -> "p"; "file", "download" -> "f"; "widget" -> "w"; "move" -> "m"; else -> "c" }
        val code = kind + (if ("it is not signed" in msg) "u" else "s") + (if (no.groupValues[1] == "REFUSED") "r" else "o"); val now = System.nanoTime() / 1_000_000
        synchronized(badOnes) { val b = badOnes[code]; badOnes[code] = if (b != null && now - b[2] < 3_600_000) longArrayOf(b[0] + 1, b[1], now) else longArrayOf(1, now, now) }
    }
    /** For the question to the lock service: what was refused since `after`. Empty nearly always. */
    fun bad(after: Long): String { val now = System.nanoTime() / 1_000_000
        return synchronized(badOnes) { badOnes.filter { it.value[2] > after }.map { "${it.key}:${it.value[0].coerceAtMost(999_999)}:${(now - it.value[1]) / 1000}" }.joinToString(",") } }
    private fun say(msg: String) { refused(msg); if (said.size < 200 && said.add(msg)) report(msg) }

    @get:Synchronized val enforce: Boolean get() = s.optBoolean("enforce", false)
    private fun no() = if (enforce) "REFUSED" else "would refuse"
    private fun forget() { for (k in listOf("signer", "seq", "org", "org_locked", "org_serial", "org_serial_for", "enforce", "cmd_at", "dev", "own_key", "own_urls", "heard")) s.remove(k); cmdAt = 0 }

    // ---- who may lock this screen
    private val ownKey: String get() = s.optString("own_key", "")
    /** Hosted: by our emergency key. Self-hosted: by nobody, unless its own signer named its owner's key. */
    @get:Synchronized val lockable: Boolean get() = hosted || ownKey.isNotEmpty()
    /** A lock service has answered this screen before. Only then is one worth waiting for at a start. */
    @get:Synchronized val heard: Boolean get() = s.optBoolean("heard", false)
    @Synchronized fun answered() { if (!heard) { s.put("heard", true); save() } }
    /** Where to ask for a lock. A self-hosted screen never contacts us, only an address its owner gave. */
    @Synchronized fun lockUrls(ours: List<String>): List<String> = if (hosted) ours else if (ownKey.isEmpty()) emptyList()
        else s.optJSONArray("own_urls").let { a -> (0 until (a?.length() ?: 0)).map { a!!.getString(it) } }
    /** From a good signature of a self-hosted signer. The first key stays: a signer taken over later can move the address, never replace the key. */
    private fun ownLock(o: JSONObject?) {
        if (hosted || o == null) return
        val k = ownKey.ifEmpty { strip(o.optString("key", "")) }
        if (key(k) == null) return
        val a = o.optJSONArray("urls") ?: JSONArray()
        s.put("own_key", k).put("own_urls", JSONArray((0 until a.length()).map { a.optString(it, "").trimEnd('/') }.filter { it.startsWith("https://") || it.startsWith("http://") }.take(2)))
    }

    /** The address this screen uses. Changed by a person at the screen = start over with the new server. */
    @Synchronized fun noteServer(url: String?) {
        val now = (url ?: "").trimEnd('/'); val was = s.optString("server", ""); val before = s.toString()
        if (was.isNotEmpty() && now.isNotEmpty() && was != now) { forget(); s.remove("hosted"); s.remove("locked"); s.remove("serial") }   // the serial too: a lock still in force must reach it again
        if (now.isNotEmpty()) s.put("server", now)
        if (ours(now)) s.put("hosted", true)
        if (s.toString() != before) save()
    }

    /** A person at the screen saves the SAME address again: the server lost its signing key, so trust it afresh. */
    @Synchronized fun startOver() { forget(); for (k in listOf("hosted", "locked", "serial", "move_at")) s.remove(k); if (ours(s.optString("server", ""))) s.put("hosted", true); save() }

    // ---- who this screen is
    /** The id this screen was last signed under. The server hands out ids, so its word alone does not change this: a hacked one
     *  could call every screen "A" and send them all what was signed for A. */
    @get:Synchronized val verifiedId: String get() = s.optString("dev", "")
    private fun notMe(m: JSONObject, deviceId: String): String? = when {
        m.optString("device", "") != deviceId -> "signed for another screen"
        verifiedId.isNotEmpty() && verifiedId != deviceId -> "the server calls this screen by another name"
        else -> null
    }

    // ---- moving to another server
    /** Only once this server has shown that it signs: a server without a signer moves screens as before. */
    @get:Synchronized val movesMustBeSigned: Boolean get() = s.optLong("seq", 0) > 0 || enforce || s.optString("signer", "").isNotEmpty()

    /** "ok" when `x` is the signature for exactly this move. */
    @Synchronized fun checkMove(x: JSONObject?, payload: JSONObject, deviceId: String): String = try {
        val m = JSONObject(x?.optString("m", "{}") ?: "{}")
        when {
            x == null -> "it is not signed"
            signerProblem(x) != null -> signerProblem(x)!!
            !verify(MOVE, x.optString("m", ""), x.optString("sig", ""), strip(x.optString("pub", ""))) -> "bad signature"
            notMe(m, deviceId) != null -> notMe(m, deviceId)!!
            !same(m.optJSONObject("payload"), payload) -> "signed for another address"
            m.optLong("at", 0) <= s.optLong("move_at", 0) -> "this move was already used"
            else -> "ok"
        }
    } catch (e: Throwable) { "unreadable signature" }

    /** The new address is saved: a first contact, unless that server is ours (same release key). `x` null = it was not signed. */
    @Synchronized fun moved(url: String, x: JSONObject?) {
        val at = try { JSONObject(x!!.getString("m")).getLong("at") } catch (e: Throwable) { 0L }
        s.put("server", url.trimEnd('/'))
        if (!(hosted && ours(url))) forget() else if (at > 0) s.remove("dev")   // a signed move: the new server gives it a new id
        if (at > 0) s.put("move_at", at)
        if (at > 0 || !hosted) { if (ours(url)) s.put("hosted", true) else s.remove("hosted") }   // an UNSIGNED move never leaves the lock's reach
        save()
    }

    private fun key(b64: String): PublicKey? = try {
        val der = decode(b64)
        if (der.size != 91) null else KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(der))
    } catch (e: Throwable) { null }

    /** Raw r||s to the DER Java wants. */
    private fun verify(label: String, text: String, sig: String, k: String): Boolean = try {
        val raw = decode(sig)
        val pk = key(k)
        if (raw.size != 64 || pk == null) false else {
            fun int(b: ByteArray): ByteArray { val v = BigInteger(1, b).toByteArray(); return byteArrayOf(2, v.size.toByte()) + v }
            val body = int(raw.copyOfRange(0, 32)) + int(raw.copyOfRange(32, 64))
            Signature.getInstance("SHA256withECDSA").run { initVerify(pk); update((label + text).toByteArray(Charsets.UTF_8)); verify(byteArrayOf(0x30, body.size.toByte()) + body) }
        }
    } catch (e: Throwable) { false }

    @Synchronized fun onNote(n: JSONObject?): String {
        val m = n?.optString("m", "") ?: ""
        if (n != null && cancelsMain(m, n.optString("sig", ""))) {   // any screen, self-hosted too: it is our key
            if (retired) return "old note"
            s.put("retired", JSONObject().put("m", m).put("sig", n.optString("sig", ""))); save()
            return "retired"
        }
        if (n == null || !verify(NOTE, m, n.optString("sig", ""), if (hosted) emergency else ownKey.ifEmpty { emergency })) return if (lockable) "not signed by the emergency key" else "self-hosted: ignored"
        val o = try { JSONObject(m) } catch (e: Throwable) { return "bad note" }
        val type = o.optString("type", "")
        val ser = o.optLong("serial", -1)
        if (type !in listOf("lock", "unlock") || ser < 0) return "bad note"
        if (!lockable) return "self-hosted: ignored"
        val scope = o.optString("scope", "")
        if (scope.startsWith("org:")) {                              // freeze or release ONE customer
            if (org.isEmpty() || scope != "org:$org") return "for another customer"
            if (ser <= orgSerial) return "old note"
            s.put("org_serial", ser).put("org_serial_for", org)
            if (type == "lock") s.put("org_locked", o.optString("id", "yes")) else s.remove("org_locked")
            save()
            return if (type == "unlock" && locked) "still locked" else type
        }
        if (scope != "hosted") return "bad note"
        if (ser <= serial) return "old note"
        s.put("serial", ser)
        if (type == "lock") s.put("locked", o.optString("id", "yes")) else s.remove("locked")
        // Every later note repeats the clean signer, so a screen that missed the all-clear still hears of it.
        val k = o.optString("signer", "")
        if (k.isNotEmpty() && k != s.optString("signer", "")) { s.put("signer", k); for (x in listOf("seq", "cmd_at", "move_at")) s.remove(x); cmdAt = 0 }
        save()
        return if (type == "unlock" && locked) "still locked" else type
    }

    /** The one checkpoint for everything the server sends. Null = ignore it. */
    @Synchronized fun admit(event: String, args: Array<Any?>, deviceId: String): Array<Any?>? = when {
        // A shell or an installed app could rewrite all of this, so it would undo every other check.
        !locked && enforce && (event == "device:pty-open" || (event == "device:command" && (args.firstOrNull() as? JSONObject)?.optString("type", "") in listOf("shell", "install_apk"))) -> { say("REFUSED remote shell or install: this server's screens take signed content only"); null }
        !locked && enforce && event == "device:unpaired" && (args.firstOrNull() as? JSONObject)?.optString("reason", "") == "deleted" -> { say("REFUSED wiping this screen: it is not signed. It asks to be paired again and keeps its content"); arrayOf(JSONObject().put("reason", "not_found")) }
        // The PIN in it is not signed: the signed device:settings-pin follows.
        !locked && enforce && event == "device:paired" && (args.firstOrNull() as? JSONObject)?.has("settings_pin") == true -> arrayOf(JSONObject((args[0] as JSONObject).toString()).apply { remove("settings_pin") })
        !locked && event in SIGNED -> command(event, args, deviceId)
        !locked -> args
        event == "device:registered" -> if (deviceId.isEmpty()) null else arrayOf(JSONObject().put("device_id", deviceId))
        event == "device:heartbeat-ack" -> arrayOf(JSONObject())
        event == "device:throttled" -> args
        else -> null
    }

    /** Overlays, remote control, screen share, talk, camera, commands: what was SIGNED is what the player gets. Null = ignore it. */
    private var cmdAt = s.optLong("cmd_at", 0)
    private fun command(event: String, args: Array<Any?>, deviceId: String): Array<Any?>? {
        val d = args.firstOrNull() as? JSONObject ?: JSONObject()
        val type = d.optString("type", "")
        if (event == "device:command" && type in UNSIGNED_OK || event == "device:live-publish" && d.optString("action", "") == "stop" || event == "device:screenshare-code" && (d.isNull("code") || d.optString("code", "").isEmpty())) return args
        var out: JSONObject? = null
        val x = d.optJSONObject("signed")
        val why = try {
            val m = JSONObject(x?.optString("m", "{}") ?: "{}")
            when {
                x == null -> "it is not signed"
                signerProblem(x) != null -> signerProblem(x)!!
                !verify(COMMAND, x.optString("m", ""), x.optString("sig", ""), strip(x.optString("pub", ""))) -> "bad signature"
                notMe(m, deviceId) != null -> notMe(m, deviceId)!!
                m.optString("event", "") != event -> "signed for something else"
                m.optLong("at", 0) <= cmdAt -> "already used"
                else -> { out = m.getJSONObject("payload"); cmdAt = m.getLong("at"); "ok" }
            }
        } catch (e: Throwable) { out = null; "unreadable signature" }
        if (out != null) {
            // Not a disk write for every finger movement: a minute's worth of those can be lost.
            if ("remote-" !in event || cmdAt - s.optLong("cmd_at", 0) > 60_000) { s.put("cmd_at", cmdAt); save() }
            return arrayOf(out)
        }
        if (movesMustBeSigned) say(no() + " " + (if (type.isNotEmpty() && event == "device:command") type else event.removePrefix("device:")) + ": " + why)
        return if (enforce) null else args
    }

    class Page(val html: String, val csp: String, val ok: Boolean)
    /** This server has shown that it signs: ask for widget pages with their proof. */
    val signs: Boolean get() = movesMustBeSigned

    /** A widget page asked for with its proof, or null = do not show it. What was SIGNED is what is shown. */
    @Synchronized fun page(text: String, widget: String, rev: Long, transparent: Boolean, deviceId: String): Page? {
        var got: Page? = null
        fun of(o: JSONObject?) = (o?.opt("html") as? String)?.let { Page(it, o.optString("csp", ""), false) }
        val why = try {
            val o = JSONObject(text); val x = o.optJSONObject("signed")
            if (x == null) { got = of(o.optJSONObject("page")); "it is not signed" } else {
                val m = JSONObject(x.optString("m", "")); got = of(m)
                signerProblem(x) ?: when {
                    !verify(PAGE, x.optString("m", ""), x.optString("sig", ""), strip(x.optString("pub", ""))) -> "bad signature"
                    notMe(m, deviceId) != null -> notMe(m, deviceId)!!
                    m.optString("widget", "") != widget || m.optLong("rev", -1) != rev || m.optBoolean("transparent", !transparent) != transparent -> "signed as another page"
                    got == null -> "unreadable signature"
                    else -> "ok"
                }
            }
        } catch (e: Throwable) { if (got == null) "it is not signed" else "unreadable signature" }
        if (why == "ok") return got?.let { Page(it.html, it.csp, true) }
        say(no() + " widget $widget: $why")
        return if (enforce) null else got
    }

    @Synchronized fun onPlaylist(p: JSONObject) { lastPayload = p }

    /** True = play it: no signature has told us to refuse such a playlist. */
    @Synchronized fun onUnsigned(): Boolean { if (movesMustBeSigned) say(no() + " this playlist: it is not signed"); return !enforce }

    @Synchronized fun onSignature(x: JSONObject?, deviceId: String): String {
        val why = try { judge(x ?: JSONObject(), deviceId) } catch (e: Throwable) { "unreadable signature" }
        say(if (why == "ok") "signature ok" else no() + " this playlist: $why")
        return why
    }

    /** Is this signer the one we trust? Null = yes. */
    private fun signerProblem(x: JSONObject): String? {
        val pem = x.optString("pub", "")
        val pub = strip(pem)
        if (key(pub) == null) return "no signer key"
        val kid = keyId(pub)
        val cert = x.optJSONObject("cert")
        val certified = cert != null && liveKeys().any { verify(CERT, cert.optString("manifest", ""), cert.optString("sig", ""), it) } &&
            JSONObject(cert.getString("manifest")).optString("pub", "") == pem
        val only = s.optString("signer", "")
        if (hosted && !certified) return "signer is not certified"
        if (only.isNotEmpty() && only != kid) return if (hosted) "signer was retired by the all-clear" else "signer changed"
        return null
    }

    private fun judge(x: JSONObject, deviceId: String): String {
        signerProblem(x)?.let { return it }
        val pub = strip(x.optString("pub", ""))
        val text = x.optString("m", "")
        if (!verify(PLAYLIST, text, x.optString("sig", ""), pub)) return "bad signature"
        val m = JSONObject(text)
        if (m.optString("device", "") != deviceId) return "signed for another screen"
        if (verifiedId.isNotEmpty() && verifiedId != deviceId && m.optString("was", "") != verifiedId) return "the server calls this screen by another name"
        val seq = m.optLong("seq", 0)
        if (seq < s.optLong("seq", 0)) return "older than what was already signed"
        val before = s.toString()
        if (s.optString("signer", "").isEmpty() && !hosted) s.put("signer", keyId(pub))   // first contact is trusted (build 0)
        s.put("dev", deviceId).put("seq", seq).put("org", m.optString("org", ""))
        if (m.optBoolean("enforce", false)) s.put("enforce", true) else s.remove("enforce")
        ownLock(m.optJSONObject("lock"))
        if (s.toString() != before) save()
        lastPayload?.let { if (!same(it, m.optJSONObject("payload"))) return "the playlist is not the one that was signed" }
        facts = withRevs(m.optJSONObject("facts") ?: JSONObject(), m.optJSONObject("payload"))
        m.optJSONArray("notes")?.let { for (i in 0 until it.length()) say("signer note: " + it.optString(i).take(80)) }
        return "ok"
    }

    private fun keyId(b64: String) = MessageDigest.getInstance("SHA-256").digest(decode(b64)).joinToString("") { "%02x".format(it) }.take(16)

    companion object {
        private const val CERT = "st-signer-cert/1\n"
        private const val NOTE = "st-statement/1\n"
        private const val PLAYLIST = "st-playlist/1\n"
        private const val MOVE = "st-move/1\n"
        private const val COMMAND = "st-command/1\n"
        private const val PAGE = "st-page/1\n"
        private val SIGNED = setOf("device:pip-show", "device:screenshare-start", "device:talk-start", "device:remote-start", "device:remote-touch", "device:remote-key", "device:live-publish", "device:command",
            "device:wifi-networks", "device:trigger-wire", "device:settings-pin", "device:content-delete", "device:screenshare-code")
        /** Harmless, and what gets a screen out of trouble when the signer is down. An update and a redirect carry their own signature. */
        private val UNSIGNED_OK = setOf("refresh", "update", "identify", "reboot", "set_server_url")
        private const val HOSTED = "screentinker.com"
        private fun ours(url: String): Boolean { val h = try { URI(url).host?.lowercase() ?: "" } catch (e: Throwable) { "" }; return h == HOSTED || h.endsWith(".$HOSTED") }

        /** Each fingerprint with the revision it is for: an older version still on disk is not a wrong file. */
        private fun withRevs(facts: JSONObject, payload: JSONObject?): JSONObject {
            val revs = HashMap<String, Long>()
            fun walk(v: Any?, depth: Int) {
                if (depth > 40) return
                if (v is JSONObject) { val r = v.optLong("content_rev", 0); if (r > 0 && !v.isNull("content_id")) revs[v.optString("content_id")] = r; for (k in v.keys()) walk(v.opt(k), depth + 1) }
                else if (v is JSONArray) for (i in 0 until v.length()) walk(v.opt(i), depth + 1)
            }
            walk(payload, 0)
            val out = JSONObject()
            for (id in facts.keys()) facts.optJSONObject(id)?.let { out.put(id, JSONObject(it.toString()).put("rev", revs[id] ?: 0L)) }
            return out
        }
        private val SAFE = listOf("layout", "orientation", "background_color", "timezone", "playback_order", "power_schedule", "preload_mode")
        private fun strip(pem: String) = pem.replace(Regex("-----[^-]+-----|\\s"), "")

        fun same(a: Any?, b: Any?): Boolean = when {
            a is JSONObject && b is JSONObject -> a.length() == b.length() && a.keys().asSequence().all { b.has(it) && same(a.opt(it), b.opt(it)) }
            a is JSONArray && b is JSONArray -> a.length() == b.length() && (0 until a.length()).all { same(a.opt(it), b.opt(it)) }
            a is Number && b is Number -> a.toDouble() == b.toDouble()
            else -> a == b
        }

        private fun entries(old: JSONArray?) = (0 until (old?.length() ?: 0)).mapNotNull { old!!.optJSONObject(it) }.filter { it.optJSONObject("p") != null }
        /** The playlists to fall back on in a lock: the current one, and up to three from before it that each stayed up for at
         *  least an hour (`at` = when it was signed, in ms). A run of quick changes never pushes out the good one. */
        fun keepHistory(old: JSONArray?, at: Long, p: JSONObject): JSONArray {
            val h = entries(old).toMutableList(); val last = h.lastOrNull()
            fun same2(a: JSONObject) = same(a.opt("assignments"), p.opt("assignments")) && same(a.opt("default_content"), p.opt("default_content"))
            if (last == null || !same2(last.getJSONObject("p"))) {
                // An empty one that did not last (a screen on its pairing card) is never the one to go back to.
                val none = last != null && last.getJSONObject("p").let { (it.optJSONArray("assignments")?.length() ?: 0) == 0 && it.optJSONObject("default_content") == null }
                if (last != null && (h.size > 1 || none) && at - last.optLong("at", 0) < 3_600_000) h.removeAt(h.size - 1)
                h.add(JSONObject().put("at", at).put("p", p))
            }
            return JSONArray().also { out -> h.takeLast(4).forEach { out.put(it) } }
        }
        /** What a locked screen shows: the last playlist from before the trouble. The owner can say when that was (`since`): then
         *  nothing newer plays, even if that leaves it empty. Otherwise an hour before the lock, or the oldest known. Null = keep what is up. */
        fun beforeTrouble(history: JSONArray?, note: JSONObject): JSONObject? {
            val o = try { JSONObject(note.optString("m", "")) } catch (e: Throwable) { return null }
            val said = o.has("since"); val since = if (said) o.optLong("since") else o.optLong("serial") - 3_600_000
            val h = entries(history)
            return (h.lastOrNull { it.optLong("at", 0) <= since } ?: if (said) null else h.firstOrNull())?.getJSONObject("p") ?: if (said) JSONObject() else null
        }

        /** What may play while locked: pictures, video and sound already on this device, and a widget page only where [hasPage]
         *  says this device holds a checked copy that needs nothing from the server (SignedPages.holds). */
        fun offlineSafe(payload: JSONObject, hasPage: (JSONObject) -> Boolean = { false }, hasFile: (String) -> Boolean): JSONObject {
            fun ok(a: JSONObject?): Boolean = if (a != null && !a.isNull("widget_id") && a.isNull("content_id") && a.isNull("remote_url")) hasPage(a) else a != null && !a.isNull("content_id") && a.isNull("widget_id") && a.isNull("remote_url") &&
                listOf("image/", "video/", "audio/").any { a.optString("mime_type", "").startsWith(it) } && hasFile(a.optString("content_id"))
            val out = JSONObject()
            for (k in SAFE) if (payload.has(k)) out.put(k, payload.get(k))
            val keep = JSONArray()
            payload.optJSONArray("assignments")?.let { for (i in 0 until it.length()) it.optJSONObject(i)?.let { a -> if (ok(a)) keep.put(a) } }
            out.put("assignments", keep)
            payload.optJSONObject("default_content")?.let { if (ok(it)) out.put("default_content", it) }
            return out
        }
    }
}
