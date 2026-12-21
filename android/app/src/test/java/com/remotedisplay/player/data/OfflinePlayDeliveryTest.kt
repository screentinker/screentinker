package com.remotedisplay.player.data

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

/**
 * Offline proof-of-play DELIVERY: a batch leaves the queue only when a reply from the server accounts
 * for it. Until 3.4.x the service cleared a batch 4 s after sending it, reply or not, so a send into
 * a dying socket, a refused write or a lost reply could cost up to 500 plays.
 *
 * The fake server below does what ws/deviceSocket.js play_offline does: INSERT OR IGNORE by
 * client_event_id, refuse an entry older than 30 days, and reply with the ids it settled (current)
 * or with counts only (an older server).
 */
class OfflinePlayDeliveryTest {

    private val now = 1_800_000_000L
    private fun q(n: Int, startAt: Long = now - 3600): OfflinePlayQueue {
        val q = OfflinePlayQueue()
        repeat(n) { i -> q.add(OfflinePlayQueue.Play(q.newId(), "c1", null, "ad.mp4", startAt + i * 15, startAt + i * 15 + 15, true)) }
        return q
    }

    private class FakeServer(val countsOnly: Boolean = false) {
        val rows = HashMap<String, Int>()
        var failing = false
        fun handle(batch: OfflinePlayQueue.Batch, nowSec: Long): JSONObject? {
            val settled = JSONArray()
            var written = 0
            for (p in batch.plays) {
                if (p.startedAtSec < nowSec - 30 * 86400) { settled.put(p.clientEventId); continue }
                if (failing) return if (countsOnly) null else JSONObject().put("batch_id", batch.batchId).put("ids", settled).put("retry", true)
                if (!rows.containsKey(p.clientEventId)) written++
                rows[p.clientEventId] = (rows[p.clientEventId] ?: 0) + 1
                settled.put(p.clientEventId)
            }
            val ack = JSONObject().put("received", batch.plays.size).put("written", written)
            return if (countsOnly) ack else ack.put("batch_id", batch.batchId).put("ids", settled)
        }
    }

    @Test fun THE_BUG_a_batch_with_no_reply_is_never_cleared_by_time_and_is_sent_again() {
        val queue = q(5)
        val ids = queue.peekBatch().map { it.clientEventId }
        val sent = queue.nextBatch(0L)
        assertNotNull(sent)
        // ...the send vanished into a dying socket. Time passes far beyond the old 4 s grace.
        assertNull("nothing new while the batch awaits its reply", queue.nextBatch(4_000L))
        assertEquals(5, queue.size)
        assertEquals(26_000L, queue.waitMs(4_000L))
        val again = queue.nextBatch(OfflinePlayQueue.ACK_TIMEOUT_MS)!!
        assertEquals("the same batch goes again", sent!!.batchId, again.batchId)
        assertEquals(ids, again.plays.map { it.clientEventId })
        val server = FakeServer()
        assertTrue(queue.onAck(server.handle(again, now)))
        assertEquals(0, queue.size)
        assertEquals(ids.toSet(), server.rows.keys)
    }

    @Test fun a_lost_reply_resends_and_the_server_keeps_one_row_per_id() {
        val queue = q(5)
        val server = FakeServer()
        server.handle(queue.nextBatch(0L)!!, now)          // written, reply lost
        queue.connectionChanged(); queue.connectionChanged() // disconnect, reconnect
        assertTrue(queue.onAck(server.handle(queue.nextBatch(10L)!!, now)))
        assertEquals(0, queue.size)
        assertEquals("one row per id", 5, server.rows.size)
        assertTrue("each id was sent twice (the server ignores the second)", server.rows.values.all { it == 2 })
    }

    @Test fun a_transient_server_failure_keeps_the_rest_and_retries() {
        val queue = q(5)
        val server = FakeServer()
        server.failing = true
        assertFalse(queue.onAck(server.handle(queue.nextBatch(0L)!!, now)))
        assertEquals(5, queue.size)
        assertNull("waits for the timeout, no hot loop", queue.nextBatch(1L))
        server.failing = false
        assertTrue(queue.onAck(server.handle(queue.nextBatch(OfflinePlayQueue.ACK_TIMEOUT_MS)!!, now)))
        assertEquals(0, queue.size)
    }

    @Test fun a_late_reply_for_batch_A_cannot_clear_batch_B() {
        val queue = q(600)
        val server = FakeServer()
        val a1 = queue.nextBatch(0L)!!
        val lateA = server.handle(a1, now)                  // held
        val a2 = queue.nextBatch(OfflinePlayQueue.ACK_TIMEOUT_MS)!!
        assertEquals(a1.batchId, a2.batchId)
        assertTrue(queue.onAck(server.handle(a2, now)))
        val b = queue.nextBatch(OfflinePlayQueue.ACK_TIMEOUT_MS + 1)!!   // B: its send is lost
        assertEquals(100, b.plays.size)
        queue.onAck(lateA)
        assertEquals("B is still queued", 100, queue.size)
        assertNull("and still awaiting its own reply", queue.nextBatch(OfflinePlayQueue.ACK_TIMEOUT_MS + 2))
    }

    @Test fun an_entry_the_server_refuses_gets_a_final_outcome() {
        val queue = q(3)
        queue.add(OfflinePlayQueue.Play(queue.newId(), "c1", null, "old.mp4", now - 40 * 86400, now - 40 * 86400 + 15, true))
        val server = FakeServer()
        assertTrue(queue.onAck(server.handle(queue.nextBatch(0L)!!, now)))
        assertEquals(0, queue.size)
        assertEquals(3, server.rows.size)
    }

    @Test fun an_older_server_counts_only_settles_the_batch_and_a_second_reply_is_swallowed() {
        val queue = q(600)
        val server = FakeServer(countsOnly = true)
        val a1 = queue.nextBatch(0L)!!
        val reply1 = server.handle(a1, now)
        val a2 = queue.nextBatch(OfflinePlayQueue.ACK_TIMEOUT_MS)!!   // timed out on this connection: sent again
        val reply2 = server.handle(a2, now)
        assertTrue(queue.onAck(reply1))
        assertEquals(100, queue.size)
        val b = queue.nextBatch(OfflinePlayQueue.ACK_TIMEOUT_MS + 1)!!   // B's send is lost
        assertFalse("the reply owed to A's second send must not settle B", queue.onAck(reply2))
        assertEquals(100, queue.size)
        assertTrue(queue.onAck(server.handle(queue.nextBatch(10 * OfflinePlayQueue.ACK_TIMEOUT_MS)!!, now)))
        assertEquals(0, queue.size)
        assertEquals(100, b.plays.size)
        assertTrue(server.rows.values.all { it >= 1 })
        assertEquals(600, server.rows.size)
    }

    @Test fun a_counts_only_reply_with_nothing_in_flight_is_ignored() {
        val queue = q(5)
        assertFalse(queue.onAck(JSONObject().put("received", 5).put("written", 5)))
        assertEquals(5, queue.size)
        queue.nextBatch(0L)
        queue.connectionChanged()   // the reply could only have come on the old connection
        assertFalse(queue.onAck(JSONObject().put("received", 5).put("written", 5)))
        assertEquals(5, queue.size)
    }

    @Test fun after_a_reply_with_ids_a_count_only_reply_settles_nothing() {
        // V-5: an older primary's count-only answer, relayed late by a replica that already settled A.
        val queue = q(1000)   // B as big as A: the received-count check cannot tell them apart
        val a = queue.nextBatch(0L)!!
        val ids = JSONArray(); a.plays.forEach { ids.put(it.clientEventId) }
        assertTrue(queue.onAck(JSONObject().put("batch_id", a.batchId).put("ids", ids).put("queued", true)))
        queue.nextBatch(1L)
        assertFalse(queue.onAck(JSONObject().put("received", 500).put("written", 500)))
        assertEquals(500, queue.size)
        queue.connectionChanged()
        queue.nextBatch(2L)
        assertTrue("a new connection to an older server still settles", queue.onAck(JSONObject().put("received", 500).put("written", 500)))
        assertEquals(0, queue.size)
    }

    @Test fun resends_back_off_to_the_cap() {
        val queue = q(1)
        var t = 0L
        val waits = ArrayList<Long>()
        repeat(6) { queue.nextBatch(t); val w = queue.waitMs(t); waits.add(w); t += w }
        assertEquals(listOf(30_000L, 60_000L, 120_000L, 240_000L, 300_000L, 300_000L), waits)
    }

    // ---- the file ---------------------------------------------------------------------------

    private fun tempDir(): File = Files.createTempDirectory("opf").toFile()

    @Test fun a_failed_write_keeps_the_last_good_file() {
        val dir = tempDir()
        val f = File(dir, "offline-plays.json")
        assertTrue(OfflinePlayFile.write(f, "A"))
        dir.setWritable(false)
        try {
            assertFalse(OfflinePlayFile.write(f, "B"))
            assertEquals("A", f.readText())
        } finally { dir.setWritable(true) }
    }

    @Test fun the_legacy_prefs_copy_is_cleared_only_once_the_file_holds_it() {
        val legacy = """[{"client_event_id":"x1","started_at":1800000000,"content_name":"a"}]"""
        val dir = tempDir()
        val f = File(dir, "offline-plays.json")
        var cleared = 0
        dir.setWritable(false)
        try {
            assertEquals(legacy, OfflinePlayFile.loadOrMigrate(f, legacy) { cleared++ })
            assertEquals("a failed move keeps the prefs copy", 0, cleared)
            assertFalse(f.exists())
        } finally { dir.setWritable(true) }
        assertEquals(legacy, OfflinePlayFile.loadOrMigrate(f, legacy) { cleared++ })
        assertEquals(1, cleared)
        assertEquals(legacy, f.readText())
        val back = OfflinePlayQueue(); back.restore(OfflinePlayFile.loadOrMigrate(f, "") { cleared++ })
        assertEquals(listOf("x1"), back.peekBatch().map { it.clientEventId })
        assertEquals(1, cleared)
    }
}
