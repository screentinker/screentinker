package com.remotedisplay.player.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * QA pass 8 devices-p8-2: the #234 resume index was saved without the list it belonged to, so a
 * screen switched from a layout to a different playlist within 90 s started the new list at the old
 * one's position (a three-slide deck opened on "Three" instead of "Home").
 */
class PlaybackResumeListTest {
    private val NOW = 1_000_000L
    private val p1 = listOf("c-imgA|", "c-vid|", "c-imgB|")
    private val deck = listOf("|w-home", "|w-two", "|w-three")

    @Test fun THE_BUG_a_different_playlist_starts_at_its_first_item() {
        val saved = Triple(2, NOW - 15_000, PlaybackResume.listSig(p1))
        assertEquals(0, PlaybackResume.startFrom(saved, deck, NOW))
    }

    @Test fun the_same_playlist_reloaded_moments_later_still_resumes() {
        val saved = Triple(2, NOW - 15_000, PlaybackResume.listSig(p1))
        assertEquals(2, PlaybackResume.startFrom(saved, p1, NOW))
    }

    @Test fun a_save_with_no_list_signature_from_an_older_build_starts_at_the_top() {
        assertEquals(0, PlaybackResume.startFrom(Triple(2, NOW - 15_000, ""), p1, NOW))
        assertEquals(0, PlaybackResume.startFrom(null, p1, NOW))
    }

    @Test fun the_window_still_applies_to_the_same_list() {
        val saved = Triple(1, NOW - PlaybackResume.RESUME_WINDOW_MS - 1, PlaybackResume.listSig(p1))
        assertEquals(0, PlaybackResume.startFrom(saved, p1, NOW))
    }

    @Test fun reordered_added_or_removed_items_are_a_different_list() {
        val sig = PlaybackResume.listSig(p1)
        assertNotEquals(sig, PlaybackResume.listSig(p1.reversed()))
        assertNotEquals(sig, PlaybackResume.listSig(p1 + "c-new|"))
        assertNotEquals(sig, PlaybackResume.listSig(p1.drop(1)))
        assertTrue(PlaybackResume.sameList(sig, PlaybackResume.listSig(p1.toList())))
        assertFalse(PlaybackResume.sameList(null, sig))
    }
}
