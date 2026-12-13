package com.remotedisplay.player.power

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * QA pass 3, players-1 (Android 7): the power schedule re-applies "on" on every socket connect, and
 * wakePanel started MainActivity because nothing was "attached" (the setup screen is not
 * MainActivity). Unpaired, MainActivity started a NEW ProvisioningActivity that showed the URL form
 * without the pairing code, and Connect then timed out on the reused socket.
 */
class WakeRelaunchTest {

    @Test
    fun anUnpairedScreenThatIsOnIsLeftOnItsSetupScreen() {
        assertFalse(WakeRelaunch.shouldStartActivity(bringToFront = true, attached = false, screenOn = true, paired = false))
        assertFalse(WakeRelaunch.shouldStartActivity(bringToFront = true, attached = true, screenOn = true, paired = false))
    }

    @Test
    fun anUnpairedScreenThatIsStillOffIsWoken() {
        assertTrue(WakeRelaunch.shouldStartActivity(bringToFront = true, attached = false, screenOn = false, paired = false))
    }

    @Test
    fun aPairedScreenKeepsTheGoogleTvWake() {
        assertTrue(WakeRelaunch.shouldStartActivity(bringToFront = true, attached = false, screenOn = true, paired = true))
        assertTrue(WakeRelaunch.shouldStartActivity(bringToFront = true, attached = true, screenOn = false, paired = true))
        assertFalse("attached and lit: nothing to fix", WakeRelaunch.shouldStartActivity(bringToFront = true, attached = true, screenOn = true, paired = true))
        assertFalse(WakeRelaunch.shouldStartActivity(bringToFront = false, attached = false, screenOn = false, paired = true))
    }

    private fun src(rel: String): String {
        val f = File("src/main/java/com/remotedisplay/player/$rel")
        assertTrue("source not found: ${f.absolutePath}", f.exists())
        return f.readText()
    }

    @Test
    fun theSetupScreenShowsALiveCodeOnEveryBindAndAfterConnect() {
        val p = src("ProvisioningActivity.kt")
        val setup = p.substring(p.indexOf("private fun setupServiceCallbacks("), p.indexOf("private fun clearServiceCallbacks("))
        // Not only in repair mode: the repair branch has its own call, and the else branch renders
        // the code for a fresh setup screen over an already registered service.
        assertTrue(Regex("""\}\s*else\s*\{[^}]*showPairingIfReady\(\)""").containsMatchIn(setup))
        val connect = p.substring(p.indexOf("private fun connectToServer("), p.indexOf("private fun armStuckTimer("))
        assertTrue("Connect on a reused socket shows the code it already has",
            connect.indexOf("showPairingIfReady()") > connect.indexOf("wsService?.connect(url)"))
    }
}
