package com.remotedisplay.player.service

import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** GHSA-rvxj 3.2: the accessibility service may only auto-confirm inside an armed, unexpired window. */
class OtaInstallWindowTest {
    @After fun reset() = OtaInstallWindow.disarm()

    @Test fun `never armed is closed`() {
        assertFalse(OtaInstallWindow.isOpen(0L, 1_000_000L))
    }

    @Test fun `armed is open until the window passes`() {
        val t0 = 1_000_000L
        OtaInstallWindow.arm(t0)
        assertTrue(OtaInstallWindow.isOpen(t0))
        assertTrue(OtaInstallWindow.isOpen(t0 + OtaInstallWindow.WINDOW_MS - 1))
        assertFalse(OtaInstallWindow.isOpen(t0 + OtaInstallWindow.WINDOW_MS))
    }

    @Test fun `disarm closes it at once`() {
        OtaInstallWindow.arm(5_000L)
        OtaInstallWindow.disarm()
        assertFalse(OtaInstallWindow.isOpen(5_001L))
    }

    @Test fun `only the result of its own session closes it`() {
        assertTrue(OtaInstallWindow.closesOn(42, 42))
        assertFalse(OtaInstallWindow.closesOn(42, 41))
        // A result that names no session fails closed.
        assertTrue(OtaInstallWindow.closesOn(42, OtaInstallWindow.NO_SESSION))
        assertTrue(OtaInstallWindow.closesOn(OtaInstallWindow.NO_SESSION, OtaInstallWindow.NO_SESSION))
        // Armed, session not created yet: an earlier session's result is not about this install.
        assertFalse(OtaInstallWindow.closesOn(OtaInstallWindow.NO_SESSION, 41))
    }

    @Test fun `an abandoned earlier session's ABORTED leaves the new session's window open (#1376)`() {
        val t0 = 1_000_000L
        OtaInstallWindow.arm(t0)
        OtaInstallWindow.bindSession(8)
        assertFalse(OtaInstallWindow.disarmFor(7))
        assertTrue(OtaInstallWindow.isOpen(t0 + 1_000L))
        assertTrue(OtaInstallWindow.disarmFor(8))
        assertFalse(OtaInstallWindow.isOpen(t0 + 1_001L))
    }

    @Test fun `arming again forgets the previous session`() {
        val t0 = 1_000_000L
        OtaInstallWindow.arm(t0)
        OtaInstallWindow.bindSession(7)
        OtaInstallWindow.arm(t0 + 10L)
        // Session 7 belongs to the previous attempt: its result must not close the new window.
        assertFalse(OtaInstallWindow.disarmFor(7))
        assertTrue(OtaInstallWindow.isOpen(t0 + 20L))
    }

    @Test fun `disarm forgets the session too`() {
        OtaInstallWindow.arm(5_000L)
        OtaInstallWindow.bindSession(9)
        OtaInstallWindow.disarm()
        OtaInstallWindow.arm(6_000L)
        assertFalse(OtaInstallWindow.disarmFor(9))
        assertTrue(OtaInstallWindow.isOpen(6_001L))
    }

    @Test fun `an ignored earlier result does not extend the window`() {
        val t0 = 1_000_000L
        OtaInstallWindow.arm(t0)
        OtaInstallWindow.bindSession(8)
        assertFalse(OtaInstallWindow.disarmFor(7))
        assertTrue(OtaInstallWindow.isOpen(t0 + OtaInstallWindow.WINDOW_MS - 1))
        assertFalse(OtaInstallWindow.isOpen(t0 + OtaInstallWindow.WINDOW_MS))
    }

    @Test fun `a clock that jumped backwards does not hold it open forever`() {
        val t0 = 10_000_000L
        val until = t0 + OtaInstallWindow.WINDOW_MS
        assertFalse(OtaInstallWindow.isOpen(until, t0 - 60_000L))
    }
}
