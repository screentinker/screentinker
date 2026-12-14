package com.remotedisplay.player.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * QA pass 7 devices-p7-1: every campaign step's row is ENDED when the step leaves the screen. Before,
 * CampaignPlayer only had start hooks: the layout row and the full-screen step's row stayed open.
 */
class CampaignStepLogTest {
    private fun log(): Pair<CampaignStepLog<String>, MutableList<String>> {
        val ended = ArrayList<String>()
        return CampaignStepLog<String> { ended.add(it) } to ended
    }

    @Test
    fun `the next step ends the one before it, once`() {
        val (l, ended) = log()
        l.started("layout A", logged = true)
        assertEquals(emptyList<String>(), ended)
        l.started("full imgA", logged = true)
        assertEquals(listOf("layout A"), ended)
        l.started("layout A", logged = true)
        assertEquals(listOf("layout A", "full imgA"), ended)
    }

    @Test
    fun `stop and the idle screen end the open step, and a second end sends nothing`() {
        val (l, ended) = log()
        l.started("layout A", logged = true)
        l.ended()
        l.ended()
        assertEquals(listOf("layout A"), ended)
        assertNull(l.current)
    }

    @Test
    fun `a step whose start was not sent is never ended`() {
        val (l, ended) = log()
        l.started("layout A", logged = true)
        l.started("log_play 0 step", logged = false)   // ends A, tracks nothing
        l.ended()
        assertEquals(listOf("layout A"), ended)
    }

    @Test
    fun `a step that keeps the stage ends its row and opens the next`() {
        val (l, ended) = log()
        l.started("layout A", logged = true)
        l.ended()                                 // CampaignPlayer: end first...
        l.started("layout A again", logged = true) // ...then the new start
        assertEquals(listOf("layout A"), ended)
        assertEquals("layout A again", l.current)
    }

    @Test
    fun `an end hook that throws never breaks the campaign`() {
        val l = CampaignStepLog<String> { throw IllegalStateException("socket gone") }
        l.started("a", logged = true)
        l.started("b", logged = true)
        assertEquals("b", l.current)
    }
}
