package com.remotedisplay.player.service

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Process
import android.util.Log
import com.remotedisplay.player.MainActivity

/**
 * Starts the player again in a fresh process. Some tablets' own background managers (Allwinner "awbms", seen on a KB1001
 * with Android 15) sometimes decide at an app's start to drop every service start it makes, without an error, until that
 * process ends. The player then shows its cache for ever: no server, and no way to hear a lock or its all-clear.
 *
 * It lives in a process of its own (":restart"), because the one that has to end cannot start its own successor.
 */
class RestartActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val old = intent.getIntExtra("pid", 0)
        if (old > 0 && old != Process.myPid()) Process.killProcess(old)          // only ever our own app's: the system allows no other
        startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        finish()
        Runtime.getRuntime().exit(0)
    }

    companion object {
        /** Tries without an answer before the process is given up: 3 s apart. */
        const val PATIENCE = 3

        /** How long after the last restart the next one may come: 0, 2, 4, 8 ... 60 minutes, so it can never loop. */
        fun waitMs(restarts: Int): Long = if (restarts <= 0) 0L else (120_000L shl (restarts - 1).coerceAtMost(5)).coerceAtMost(3_600_000L)

        /** A clock that jumped back must not hold a stuck player: then it counts as long ago. */
        fun due(restarts: Int, last: Long, now: Long): Boolean = now < last || now - last >= waitMs(restarts)

        private fun prefs(c: Context) = c.getSharedPreferences("service_restart", Context.MODE_PRIVATE)

        /** The service answered: the next trouble starts counting afresh. */
        fun fine(c: Context) { if (prefs(c).contains("n")) prefs(c).edit().clear().apply() }

        fun restartIfDue(c: Activity): Boolean {
            val p = prefs(c); val n = p.getInt("n", 0); val now = System.currentTimeMillis()
            if (!due(n, p.getLong("at", 0L), now)) return false
            p.edit().putInt("n", n + 1).putLong("at", now).commit()              // on disk before this process ends
            Log.w("MainActivity", "the service is being kept from starting: restarting the player (${n + 1})")
            return try { c.startActivity(Intent(c, RestartActivity::class.java).putExtra("pid", Process.myPid()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); true }
            catch (e: Exception) { Log.e("MainActivity", "restart: ${e.message}"); false }
        }
    }
}
