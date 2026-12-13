package com.remotedisplay.player.power

/**
 * Should a wake (WebSocketService.wakePanel) start MainActivity? Pure, so it is unit tested.
 *
 * Start it when nothing is attached or the screen is still off after the wake lock: a launch is the
 * wake that works on Android 14 Google TV (ScheduledWakeRelaunchTest). The schedule re-applies "on"
 * on EVERY socket connect, though, and on a screen that is not paired yet the setup screen
 * (ProvisioningActivity) is what shows, not MainActivity, so "nothing attached" is always true
 * there. Starting MainActivity then replaced the setup screen with a fresh one that had lost its
 * pairing code (QA pass 3, players-1, Android 7). So an unpaired screen that is already on is left
 * alone; one that is still off is woken as before.
 */
object WakeRelaunch {
    fun shouldStartActivity(bringToFront: Boolean, attached: Boolean, screenOn: Boolean, paired: Boolean): Boolean =
        bringToFront && (!attached || !screenOn) && (paired || !screenOn)
}
