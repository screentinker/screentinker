package com.remotedisplay.player.power

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The scheduled morning wake on Android 14 Google TV (Kogan report, 2026-12).
 *
 * Reproduced on the API 34 google-tv emulator with the player as device owner: the schedule's
 * lockNow() slept the panel, and at the "on" edge the wake lock was "acquired" twice and the panel
 * stayed Asleep, with nothing logged. The Activity still existed, so wakePanel only called
 * setTurnScreenOn(true) on it, which does nothing for a STOPPED Activity: the window manager turns
 * the screen on when an Activity with that flag is LAUNCHED and becomes visible. Starting
 * MainActivity on every wake fixed it ("Waking up from Asleep ... TURN_ON:handleTurnScreenOn"),
 * with the Activity alive and with it destroyed.
 *
 * Source-level, the house style for wiring that needs an emulator to run (see
 * PowerScheduleServiceOwnershipTest).
 */
class ScheduledWakeRelaunchTest {

    private fun src(rel: String): String {
        val f = File("src/main/java/com/remotedisplay/player/$rel")
        assertTrue("source not found: ${f.absolutePath}", f.exists())
        return f.readText()
    }

    private fun body(text: String, signature: String): String {
        val start = text.indexOf(signature)
        assertTrue("$signature not found", start >= 0)
        val next = text.indexOf("\n    private fun ", start + signature.length)
        return if (next < 0) text.substring(start) else text.substring(start, next)
    }

    @Test
    fun everyWakeStartsTheActivityEvenWhenOneIsAttached() {
        val wake = body(src("service/WebSocketService.kt"), "private fun wakePanel(")
        assertTrue("the relaunch must not be limited to 'no Activity attached'", !wake.contains("bringToFront && !attached)"))
        // ...but a reconnect re-applies "on" with the screen already lit: that must not pull the
        // player over Settings. Only a screen still off after the wake lock gets the relaunch.
        assertTrue("relaunch when nothing is attached OR the screen is still off (WakeRelaunch)",
            wake.contains("WakeRelaunch.shouldStartActivity(bringToFront, attached, screenOn, config.isPaired)"))
        assertTrue("screenOn is the PowerManager's", wake.contains(".isInteractive"))
        assertTrue("it starts MainActivity", wake.contains("startActivity(Intent(this@WebSocketService, MainActivity::class.java)"))
        assertTrue("as a wake", wake.contains("putExtra(MainActivity.EXTRA_WAKE, true)"))
        assertTrue("and checks that the screen really came on", wake.contains("checkWoke()"))
    }

    @Test
    fun theActivityTurnsTheScreenOnWhenLaunchedToWake() {
        val activity = src("MainActivity.kt")
        val apply = body(activity, "private fun applyWakeIntent(")
        assertTrue(apply.contains("setTurnScreenOn(true)"))
        assertTrue(apply.contains("setShowWhenLocked(true)"))
        assertTrue("a destroyed Activity relaunched to wake", Regex("""super\.onCreate\(savedInstanceState\)\s+applyWakeIntent\(intent\)""").containsMatchIn(activity))
        assertTrue("a live one (singleTask)", Regex("""super\.onNewIntent\(intent\)\s+applyWakeIntent\(intent\)""").containsMatchIn(activity))
    }

    @Test
    fun thePlayerComesBackInFrontAfterAnyWakeWhenSleepTookItAway() {
        val service = src("service/WebSocketService.kt")
        assertTrue(service.contains("Intent.ACTION_SCREEN_ON -> { emitEvent(\"display_on\", detail = \"Screen on\"); onScreenOn() }"))
        assertTrue("only when sleep is what stopped it", body(service, "private fun onScreenOn(").contains("MainActivity.stoppedBySleep"))
        assertTrue("and not when it is already showing", body(service, "private fun bringBackIfGone(").contains("MainActivity.playerVisible"))
        val activity = src("MainActivity.kt")
        assertTrue("armed by a stop while asleep", activity.contains("if (asleep) stoppedBySleep = true"))
        // The launcher pushing the player off right after a wake is a stop with the screen ON:
        // it must not disarm the bring-back (it did, on the google-tv emulator).
        assertTrue("never cleared by a later stop or start", !Regex("""(?m)^\s+stoppedBySleep = false""").containsMatchIn(activity))
    }

    @Test
    fun turnScreenOnIsDeclared() {
        val manifest = File("src/main/AndroidManifest.xml").readText()
        assertTrue(manifest.contains("<uses-permission android:name=\"android.permission.TURN_SCREEN_ON\" />"))
    }
}
