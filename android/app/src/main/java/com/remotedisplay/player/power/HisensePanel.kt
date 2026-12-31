package com.remotedisplay.player.power

import android.content.Context
import android.os.Build
import android.util.Log
import java.io.InputStream
import java.net.InetSocketAddress
import java.net.Socket

/**
 * The backlight of a Hisense commercial display (#1305), through the maker's own IP Control on the display itself.
 *
 * On a DM66D Android accepts "go to sleep" and stays awake, so a screen off did nothing there. The IP Control app that comes with
 * these displays does switch the panel, needs no permission, and keeps the network up while the panel is dark.
 *
 * ⚠️ ONLY EVER 127.0.0.1, AND ONLY AFTER IT HAS ANSWERED LIKE ONE. Port 8000 is a common port: nothing is sent unless this is a
 * Hisense or has that app, and no OFF is sent to something that did not first answer the status question correctly.
 */
class HisensePanel(private val port: Int = PORT, private val id: Int = 1, private val timeoutMs: Int = 2_000) {

    /** true = lit, false = dark, null = it did not answer (as it should). */
    fun lit(): Boolean? = talk(frame(QUERY, 0x01, id))?.let { r -> answer(r, QUERY)?.takeIf { it.size >= 2 && it[it.size - 2] == id }?.last() }?.let { if (it == 1) true else if (it == 0) false else null }

    /** Switches the panel, and says whether it is now as asked. Asks first: nothing is sent to a panel that already is. */
    fun set(on: Boolean): Boolean {
        val now = lit() ?: return false
        if (now == on) return true
        talk(frame(SWITCH, 0x00, id, if (on) 1 else 0)) ?: return false
        repeat(TRIES) {                                       // its own status is the proof, not that it took the command
            if (lit() == on) return true
            Thread.sleep(PAUSE_MS)
        }
        return false
    }

    private fun talk(out: ByteArray): ByteArray? = try {
        Socket().use { s ->
            s.connect(InetSocketAddress("127.0.0.1", port), timeoutMs)
            s.soTimeout = timeoutMs
            s.getOutputStream().apply { write(out); flush() }
            read(s.getInputStream(), System.nanoTime() + timeoutMs * 1_000_000L)
        }
    } catch (e: Exception) { null }

    companion object {
        private const val TAG = "HisensePanel"
        const val PORT = 8000
        const val APP = "com.xbh.ipcontrol"
        private const val QUERY = 0x32
        private const val SWITCH = 0x31
        private const val TRIES = 5
        private const val PAUSE_MS = 400L
        private const val PREFS = "hisense_panel"

        /** DD FF, two bytes of length (from C1 to the check byte), C1, the command, its data, the check byte, BB CC. */
        fun frame(command: Int, vararg data: Int): ByteArray {
            val body = intArrayOf(0, data.size + 4, 0xC1, command, 0, *data)
            return bytes(0xDD, 0xFF, *body, body.fold(0) { a, b -> a xor b }, 0xBB, 0xCC)
        }

        /** The data of a well formed answer (AB AB ... CD CD) to [command], or null. */
        fun answer(r: ByteArray, command: Int): List<Int>? {
            val v = r.map { it.toInt() and 0xFF }
            if (v.size < 10 || v[0] != 0xAB || v[1] != 0xAB || v[v.size - 2] != 0xCD || v[v.size - 1] != 0xCD) return null
            val body = v.subList(2, v.size - 3)
            if ((v[2] shl 8 or v[3]) != v.size - 6 || v[4] != 0xC1 || v[5] != command || body.fold(0) { a, b -> a xor b } != v[v.size - 3]) return null
            return v.subList(6, v.size - 3)
        }

        /** One answer: up to its own length, never more than 64 bytes, never past the deadline. */
        private fun read(input: InputStream, deadline: Long): ByteArray? {
            val out = ArrayList<Byte>()
            while (out.size < 64 && System.nanoTime() < deadline) {
                val b = input.read()
                if (b < 0) break
                out.add(b.toByte())
                if (out.size >= 4 && out.size == ((out[2].toInt() and 0xFF shl 8) or (out[3].toInt() and 0xFF)) + 6) return out.toByteArray()
            }
            return null
        }

        private fun bytes(vararg v: Int) = ByteArray(v.size) { v[it].toByte() }

        /** Is this a display worth asking? Decided without touching the network. */
        fun worthAsking(maker: String?, brand: String?, hasApp: Boolean) =
            hasApp || listOf(maker, brand).any { it.orEmpty().contains("hisense", ignoreCase = true) }

        fun here(c: Context): HisensePanel? {
            val app = try { c.packageManager.getPackageInfo(APP, 0); true } catch (_: Throwable) { false }
            return if (worthAsking(Build.MANUFACTURER, Build.BRAND, app)) HisensePanel() else null
        }

        private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

        /** Did it answer the last time it was asked? For what this player says it can do. */
        fun answered(c: Context): Boolean = prefs(c).getBoolean("answered", false)
        fun noteAnswered(c: Context, yes: Boolean) { if (answered(c) != yes) prefs(c).edit().putBoolean("answered", yes).apply() }

        /** Dark because of us? Kept over a restart, so the morning still lights a panel that an update restarted at night. */
        fun darkByUs(c: Context): Boolean = prefs(c).getBoolean("dark", false)
        fun noteDark(c: Context, dark: Boolean) { if (darkByUs(c) != dark) prefs(c).edit().putBoolean("dark", dark).commit().also { if (!it) Log.w(TAG, "state not kept") } }
    }
}
