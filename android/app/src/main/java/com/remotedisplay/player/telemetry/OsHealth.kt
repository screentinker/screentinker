package com.remotedisplay.player.telemetry

import android.content.Context
import android.os.Build
import com.remotedisplay.player.admin.STPolicy
import org.json.JSONObject

/**
 * The device:os-health report (server lib/device-health.js), REPORT ONLY: the device's own
 * system-update policy installs updates, never this app.
 *
 * What Android lets an app see: the security patch date it runs (every device, every tier), and,
 * as device owner on Android 8+, whether a system update is waiting and whether it is a security
 * one. Package names do not exist here; the patch date is the useful part, because an old one means
 * the maker has stopped shipping updates. `updates` stays null when it cannot be known, which the
 * server treats as unknown, never as "up to date".
 */
object OsHealth {
    fun report(context: Context): JSONObject {
        val pending = STPolicy(context).pendingSystemUpdate()
        return JSONObject().apply {
            put("os", "Android ${Build.VERSION.RELEASE}")
            // The Linux kernel version (e.g. 6.1.25-android14-11), as on the Pi; Build.DISPLAY is a
            // build id, not a kernel.
            put("kernel", (System.getProperty("os.version") ?: "").take(80))
            val patch = Build.VERSION.SECURITY_PATCH ?: ""
            if (Regex("""^\d{4}-\d{2}-\d{2}$""").matches(patch)) put("security_patch", patch)
            if (pending != null) {
                put("updates", if (pending.first) 1 else 0)
                put("security_updates", if (pending.first && pending.second) 1 else 0)
            } else {
                put("updates", JSONObject.NULL)
                put("security_updates", JSONObject.NULL)
            }
            lowPowerStandby(context)?.let { put("power", JSONObject().put("low_power_standby", it)) }
            put("reboot_required", false)
            put("auto_update_supported", false)
            put("checked_at", System.currentTimeMillis())
        }
    }

    /**
     * Android 13+ Low Power Standby. Where it is on (Google TV's "Optimized" energy mode turns it on
     * by default), a few seconds after the panel sleeps every app not on the system's allow-list
     * loses its network: the dashboard loses the screen overnight and nothing sent to it arrives
     * until someone wakes it by hand. The player cannot turn it off (MANAGE_LOW_POWER_STANDBY is
     * signature-only), so it is reported. null where the API does not exist.
     */
    private fun lowPowerStandby(context: Context): Boolean? {
        if (Build.VERSION.SDK_INT < 33) return null
        return try {
            (context.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager).isLowPowerStandbyEnabled
        } catch (_: Throwable) { null }
    }
}
