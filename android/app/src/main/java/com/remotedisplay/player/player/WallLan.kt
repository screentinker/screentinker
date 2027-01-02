package com.remotedisplay.player.player

import android.util.Log
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.nio.ByteBuffer
import java.security.SecureRandom

/**
 * The local tick of a wall played as one TV (server/lib/slide-wall.js lanClock; native/net/wall_lan.py is the same on the
 * Pi). The leader answers on UDP; the others ask a few times a second and give the answers to [WallClock]. One request is one
 * answer, shorter than the request, and only with the wall's key, so the port is of no use to anyone else.
 *
 *   request  "STW1" key(16) nonce(8) zeros(8)      answer  "STW2" nonce(8) the wall's time in ms (double, big endian)
 */
class WallLan private constructor(private val host: String, private val port: Int, private val key: ByteArray, private val leader: Boolean, private val clock: WallClock) {
    @Volatile private var stopped = false
    @Volatile private var socket: DatagramSocket? = null
    private val thread = Thread({
        // Opened again whenever it ends or the leader goes quiet: on Android a connected socket stays deaf after the
        // leader restarted (its port was closed for a moment), and after this player moved to another network.
        while (!stopped) {
            try { if (leader) answer() else ask() } catch (e: Exception) { if (!stopped) Log.i(TAG, "no local tick: ${e.message}") } finally { try { socket?.close() } catch (_: Exception) {} }
            try { if (!stopped) Thread.sleep(REOPEN_MS) } catch (_: InterruptedException) {}
        }
    }, "wall-lan").apply { isDaemon = true }

    fun stop() { stopped = true; thread.interrupt(); try { socket?.close() } catch (_: Exception) {} }

    private fun answer() {
        val s = DatagramSocket(null).also { socket = it }
        s.reuseAddress = true
        s.bind(InetSocketAddress(port))
        if (stopped) return
        val p = DatagramPacket(ByteArray(64), 64)
        while (!stopped) {
            p.length = 64
            try { s.receive(p) } catch (e: Exception) { if (stopped || s.isClosed) return; continue }
            val reply = replyTo(p.data, p.length, key, clock.at(WallClock.uptimeMs())) ?: continue
            try { s.send(DatagramPacket(reply, reply.size, p.socketAddress)) } catch (_: Exception) {}
        }
    }

    private fun ask() {
        val s = DatagramSocket().also { socket = it }
        s.connect(InetAddress.getByName(host), port)      // answers from anyone else are dropped
        if (stopped) return
        s.soTimeout = 250
        val rnd = SecureRandom(); val nonce = ByteArray(8); val p = DatagramPacket(ByteArray(64), 64); var heard = 0; var quiet = 0
        while (!stopped) {
            rnd.nextBytes(nonce)
            val req = request(key, nonce)
            val sent = WallClock.uptimeMs()
            try {
                s.send(DatagramPacket(req, req.size))
                while (true) {
                    p.length = 64
                    s.receive(p)
                    val now = WallClock.uptimeMs()
                    val t = timeIn(p.data, p.length, nonce) ?: continue      // a late answer to an earlier question
                    if (clock.ingest(sent, now, t, local = true) && ++heard == 5) Log.i(TAG, "following the wall's leader on the local network")
                    quiet = 0
                    break
                }
            } catch (e: Exception) {      // nobody there: the server's clock goes on
                if (stopped || s.isClosed) return
                if (++quiet >= QUIET) { if (heard >= 5) Log.i(TAG, "the wall's leader went quiet"); return }
            }
            try { Thread.sleep(400) } catch (_: InterruptedException) { return }
        }
    }

    companion object {
        private const val TAG = "WallLan"
        private const val QUIET = 6              // unanswered questions in a row, about 4 s
        private const val REOPEN_MS = 1000L

        fun request(key: ByteArray, nonce: ByteArray): ByteArray = ByteBuffer.allocate(36).put("STW1".toByteArray()).put(key).put(nonce).array()

        fun replyTo(data: ByteArray, length: Int, key: ByteArray, nowMs: Double?): ByteArray? {
            if (nowMs == null || length != 36 || String(data, 0, 4, Charsets.ISO_8859_1) != "STW1" || !data.copyOfRange(4, 20).contentEquals(key)) return null
            return ByteBuffer.allocate(20).put("STW2".toByteArray()).put(data, 20, 8).putDouble(nowMs).array()
        }

        fun timeIn(data: ByteArray, length: Int, nonce: ByteArray): Double? =
            if (length != 20 || String(data, 0, 4, Charsets.ISO_8859_1) != "STW2" || !data.copyOfRange(4, 12).contentEquals(nonce)) null
            else ByteBuffer.wrap(data, 12, 8).double

        /** Running, or null: no (usable) address came with the wall. */
        fun start(cfg: JSONObject?, leader: Boolean, clock: WallClock): WallLan? {
            val hex = cfg?.optString("key", "") ?: return null
            val host = cfg.optString("host", ""); val port = cfg.optInt("port", 0)
            if (!Regex("^[0-9a-f]{32}$").matches(hex) || host.isEmpty() || port !in 1024..65535) return null
            val key = ByteArray(16) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
            return WallLan(host, port, key, leader, clock).also { it.thread.start() }
        }
    }
}
