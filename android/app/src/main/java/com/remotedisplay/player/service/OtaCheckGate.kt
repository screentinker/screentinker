package com.remotedisplay.player.service

import java.util.concurrent.locks.ReentrantLock

/**
 * One update check at a time.
 *
 * ⚠️ WHY. checkForUpdate() runs each check on its own thread, and the download runs inside the
 * check. Two checks used to overlap: an operator's forced check started downloading the update,
 * and a second later the 30-minute timer check ran too. Unforced, and outside the rollout wave, the
 * timer check was told "no update", read the pending OTA state as "the install landed", cleared it
 * and swept the staging directory, deleting the APK the forced check was still writing. The forced
 * check then found 0 bytes and blamed the server ("the update on the server is stale"). Seen on a
 * real tablet, 2026-12-04.
 *
 * Policy: an unforced check that finds another check running skips (the next timer tick retries).
 * A forced check waits for the running one to finish, because a person pressed the button and is
 * waiting for an answer.
 */
class OtaCheckGate {
    private val lock = ReentrantLock()

    /** true = the caller may run its check and MUST call [exit] afterwards. */
    fun enter(forced: Boolean): Boolean {
        if (forced) {
            lock.lock()
            return true
        }
        return lock.tryLock()
    }

    fun exit() {
        if (lock.isHeldByCurrentThread) lock.unlock()
    }

    val busy: Boolean get() = lock.isLocked
}
