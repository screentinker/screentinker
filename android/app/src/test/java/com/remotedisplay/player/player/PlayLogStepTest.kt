package com.remotedisplay.player.player

import org.junit.Assert.assertEquals
import org.junit.Test

/** QA devices-p6-2: a one-item playlist loop ends its play before starting the next. */
class PlayLogStepTest {
    private data class I(val id: String, val log: Boolean = true)
    private fun ev(prev: I?, next: I) = PlayLogStep.events(prev, next) { it.log }.map { "${it.first}:${it.second.id}" }

    @Test
    fun `the same item coming round again ends the last play and starts a new one`() {
        val img = I("imgB")
        // Previously: [play_start:imgB] only, so every loop opened a row and none was closed.
        assertEquals(listOf("play_end:imgB", "play_start:imgB"), ev(img, img))
    }

    @Test
    fun `an advance ends the previous item and starts the next`() {
        assertEquals(listOf("play_end:a", "play_start:b"), ev(I("a"), I("b")))
    }

    @Test
    fun `the first item only starts, and an item left out of proof of play starts nothing`() {
        assertEquals(listOf("play_start:a"), ev(null, I("a")))
        assertEquals(listOf("play_end:a"), ev(I("a"), I("quiet", log = false)))
    }

    @Test
    fun `ten loops of one item give ten starts and nine ends, never two open at once`() {
        val img = I("imgB")
        var logged: I? = null
        var open = 0
        repeat(10) {
            for (e in PlayLogStep.events(logged, img) { it.log }) {
                if (e.first == "play_start") open++ else open--
                org.junit.Assert.assertTrue("two plays open at once", open <= 1)
            }
            logged = img
        }
        assertEquals(1, open)
    }
}
