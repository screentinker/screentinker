package com.remotedisplay.player.service

import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock

/**
 * One update check at a time, for the whole PROCESS.
 *
 * ⚠️ WHY. checkForUpdate() runs each check on its own thread, and the download runs inside the
 * check. Two checks used to overlap: an operator's forced check started downloading the update,
 * and a second later the 30-minute timer check ran too. Unforced, and outside the rollout wave, the
 * timer check was told "no update", read the pending OTA state as "the install landed", cleared it
 * and swept the staging directory, deleting the APK the forced check was still writing. The forced
 * check then found 0 bytes and blamed the server ("the update on the server is stale"). Seen on a
 * real tablet, 2026-12-04.
 *
 * ⚠️ ONE GATE PER PROCESS ([shared]), not per UpdateChecker: MainActivity builds a new UpdateChecker
 * in every onCreate, and a recreated Activity's first check must still see the old instance's
 * download running.
 *
 * Policy:
 *  - an unforced check that finds another check running skips (the next timer tick retries);
 *  - a forced check waits for it, up to [FORCED_WAIT_MS], because a person pressed the button;
 *  - "clear update cache" does not delete files while a check runs;
 *  - a forced check that arrives right after an install was launched does not launch a second one
 *    (a second PackageInstaller session abandons the first, which may be waiting for a confirm).
 */
class OtaCheckGate {
    private val lock = ReentrantLock()
    @Volatile private var installLaunchedAt = 0L

    /** true = the caller may run its check and MUST call [exit] afterwards. */
    fun enter(forced: Boolean, waitMs: Long = FORCED_WAIT_MS): Boolean =
        if (forced) lock.tryLock(waitMs, TimeUnit.MILLISECONDS) else lock.tryLock()

    fun exit() {
        if (lock.isHeldByCurrentThread) lock.unlock()
    }

    val busy: Boolean get() = lock.isLocked

    fun noteInstallLaunched(now: Long) { installLaunchedAt = now }

    /** An install was launched within [windowMs]: let it land (or fail) before launching another. */
    fun installJustLaunched(now: Long, windowMs: Long = INSTALL_SETTLE_MS): Boolean =
        installLaunchedAt > 0 && now - installLaunchedAt in 0 until windowMs

    companion object {
        /** The process-wide gate. */
        val shared = OtaCheckGate()
        const val FORCED_WAIT_MS = 5L * 60 * 1000
        const val INSTALL_SETTLE_MS = 2L * 60 * 1000
    }
}
