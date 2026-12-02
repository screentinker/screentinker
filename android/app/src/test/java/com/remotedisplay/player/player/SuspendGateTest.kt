package com.remotedisplay.player.player

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The suspended-screen hold. The defect: a suspended Android screen put its card up, then playItem()
 * hid it on the next item and the playlist played on (48,536 logged plays in 7 days on one screen).
 * Suspension is a persisted STATE that only a non-suspended payload lifts.
 */
class SuspendGateTest {

    private class MemStore : SuspendGate.Store {
        override var suspended = false
        override var suspendedMessage = ""
    }

    private fun suspendedPayload(reason: String = "device_limit", message: String = "Device Limit Reached",
                                 detail: String = "Upgrade your plan to activate this display.") =
        JSONObject().put("suspended", true).put("reason", reason).put("message", message).put("detail", detail)
            // The server now also carries the reserved paused page; a holding player ignores it.
            .put("assignments", JSONArray().put(JSONObject().put("widget_id", "st-paused-card").put("duration_sec", 3600)))

    private fun normalPayload() = JSONObject()
        .put("assignments", JSONArray().put(JSONObject().put("content_id", "menu").put("duration_sec", 10)))

    @Test fun `a normal payload on a playing screen changes nothing`() {
        val g = SuspendGate(MemStore())
        assertEquals(SuspendGate.Transition.NONE, g.onPayload(normalPayload()))
        assertTrue(g.mayPlay()); assertTrue(g.mayHideCard()); assertTrue(g.mayLogPlayStart())
    }

    @Test fun `a suspended payload enters the hold and every gate closes`() {
        val store = MemStore()
        val g = SuspendGate(store)
        assertEquals(SuspendGate.Transition.ENTER, g.onPayload(suspendedPayload()))
        assertTrue(g.isSuspended)
        assertFalse("nothing may start playback", g.mayPlay())
        assertFalse("playItem and friends may not hide the card", g.mayHideCard())
        assertFalse("no proof-of-play while suspended", g.mayLogPlayStart())
        assertEquals("Device Limit Reached\nUpgrade your plan to activate this display.", g.cardText)
        assertTrue("persisted for a reboot", store.suspended)
    }

    @Test fun `a repeated suspended payload stays suspended and refreshes the card text`() {
        val g = SuspendGate(MemStore())
        g.onPayload(suspendedPayload())
        assertEquals(SuspendGate.Transition.STAY,
            g.onPayload(suspendedPayload("trial_expired", "Trial Expired", "Your free Pro trial has ended.")))
        assertEquals("Trial Expired\nYour free Pro trial has ended.", g.cardText)
        assertFalse(g.mayPlay())
    }

    @Test fun `only a non-suspended payload lifts it, and then playback may resume`() {
        val store = MemStore()
        val g = SuspendGate(store)
        g.onPayload(suspendedPayload())
        assertEquals(SuspendGate.Transition.EXIT, g.onPayload(normalPayload()))
        assertTrue(g.mayPlay()); assertTrue(g.mayHideCard()); assertTrue(g.mayLogPlayStart())
        assertFalse(store.suspended)
        assertEquals("", store.suspendedMessage)
    }

    @Test fun `a reboot while suspended comes back suspended (the cached playlist must not play)`() {
        val store = MemStore()
        SuspendGate(store).onPayload(suspendedPayload("trial_expired", "Trial Expired", "Upgrade."))
        // New process: a fresh gate over the same persisted store, before any server answer.
        val afterBoot = SuspendGate(store)
        assertTrue(afterBoot.isSuspended)
        assertFalse(afterBoot.mayPlay())
        assertEquals("Trial Expired\nUpgrade.", afterBoot.cardText)
    }

    @Test fun `an offline plan replay (suspension stripped) does not lift the hold`() {
        // mergeOfflineState removes `suspended`, so a replayed state looks like a normal payload. The
        // driver is gated on mayPlay() BEFORE it builds one; this pins that the gate is what holds.
        val g = SuspendGate(MemStore())
        g.onPayload(suspendedPayload())
        assertFalse(g.mayPlay())
    }

    @Test fun `missing or null message and detail fall back to the generic card`() {
        val p = JSONObject().put("suspended", true).put("message", JSONObject.NULL)
        assertEquals(SuspendGate.DEFAULT_CARD, SuspendGate.cardTextOf(p))
        val g = SuspendGate(MemStore())
        assertEquals(SuspendGate.DEFAULT_CARD, g.cardText)
    }

    @Test fun `suspended false is not a suspension`() {
        val g = SuspendGate(MemStore())
        assertEquals(SuspendGate.Transition.NONE, g.onPayload(normalPayload().put("suspended", false)))
        assertTrue(g.mayPlay())
    }

    @Test fun `a pushed PiP is refused while suspended and allowed again after`() {
        val g = SuspendGate(MemStore())
        assertTrue(g.mayShowOverlay())
        g.onPayload(suspendedPayload())
        assertFalse(g.mayShowOverlay())
        g.onPayload(normalPayload())
        assertTrue(g.mayShowOverlay())
    }

    @Test fun `unpair or delete clears the persisted suspension (a re-pair starts fresh)`() {
        val store = MemStore()
        SuspendGate(store).onPayload(suspendedPayload())
        SuspendGate(store).clear()
        assertFalse(store.suspended)
        assertEquals("", store.suspendedMessage)
        val afterRepair = SuspendGate(store)
        assertTrue(afterRepair.mayPlay())
        assertEquals("nothing to lift any more", SuspendGate.Transition.NONE, afterRepair.onPayload(normalPayload()))
    }
}
