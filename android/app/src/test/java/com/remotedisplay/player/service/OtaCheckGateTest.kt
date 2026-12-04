package com.remotedisplay.player.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The 2026-12-04 race: a forced check was downloading the update when the timer check ran,
 * cleared the OTA state and deleted the APK under it. One check at a time, unforced ones skip,
 * forced ones wait.
 */
class OtaCheckGateTest {

    /** Runs [body] on another thread while it holds the gate; returns once it holds it. */
    private fun holdOnOtherThread(gate: OtaCheckGate, release: CountDownLatch): Thread {
        val holding = CountDownLatch(1)
        val t = Thread {
            assertTrue(gate.enter(forced = false))
            holding.countDown()
            release.await(5, TimeUnit.SECONDS)
            gate.exit()
        }
        t.start()
        assertTrue(holding.await(5, TimeUnit.SECONDS))
        return t
    }

    @Test fun anUnforcedCheckSkipsWhileAnotherRuns() {
        val gate = OtaCheckGate()
        val release = CountDownLatch(1)
        val t = holdOnOtherThread(gate, release)
        var entered = false
        val probe = Thread { entered = gate.enter(forced = false); if (entered) gate.exit() }
        probe.start(); probe.join(5000)
        assertFalse("the timer check must not run beside the forced one", entered)
        release.countDown(); t.join(5000)
    }

    @Test fun aForcedCheckWaitsForTheRunningOneThenRuns() {
        val gate = OtaCheckGate()
        val release = CountDownLatch(1)
        val t = holdOnOtherThread(gate, release)
        val forcedRan = AtomicBoolean(false)
        val forced = Thread { if (gate.enter(forced = true)) { forcedRan.set(true); gate.exit() } }
        forced.start()
        forced.join(300)
        assertFalse("forced must wait, not run beside the other check", forcedRan.get())
        release.countDown()
        forced.join(5000); t.join(5000)
        assertTrue("forced must run once the other check finished", forcedRan.get())
    }

    @Test fun theGateIsFreeAgainAfterExit() {
        val gate = OtaCheckGate()
        assertTrue(gate.enter(forced = false))
        assertTrue(gate.busy)
        gate.exit()
        assertFalse(gate.busy)
        assertTrue(gate.enter(forced = false))
        gate.exit()
    }

    @Test fun exitWithoutHoldingIsHarmless() {
        val gate = OtaCheckGate()
        gate.exit()
        assertFalse(gate.busy)
    }

    // ---- why a download was rejected (the old message blamed the server for a cut-off download)

    @Test fun aZeroByteDownloadIsIncompleteNotStale() {
        val r = OtaThrottle.badDownloadReason("3.3.0", null, 0, 30_044_983)
        assertTrue(r, r.startsWith("download incomplete: got 0 of 30044983 bytes"))
        assertFalse(r, r.contains("stale"))
    }

    @Test fun aShortDownloadIsIncompleteEvenIfSomehowReadable() {
        val r = OtaThrottle.badDownloadReason("3.3.0", "3.3.0", 1000, 2000)
        assertTrue(r, r.startsWith("download incomplete"))
    }

    @Test fun anUnreadableFileOfUnknownLengthIsNotBlamedOnTheServer() {
        val r = OtaThrottle.badDownloadReason("3.3.0", null, 512, -1)
        assertEquals("downloaded file is not a readable APK (512 bytes) — will retry", r)
    }

    @Test fun aCompleteApkOfAnotherVersionIsStillStale() {
        val r = OtaThrottle.badDownloadReason("3.3.0", "3.2.6", 2000, 2000)
        assertEquals("server served 3.2.6 but advertised 3.3.0 — the update on the server is stale", r)
    }
}
