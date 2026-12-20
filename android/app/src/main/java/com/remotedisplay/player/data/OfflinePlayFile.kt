package com.remotedisplay.player.data

import java.io.File
import java.io.FileOutputStream

/**
 * The offline play backlog on disk (#1252): its own file, written atomically, plus the one-time move
 * from an older build's SharedPreferences copy. Plain java.io so it is tested on the JVM.
 */
object OfflinePlayFile {

    /**
     * Write [text] to [file]: a temp file, fsync, rename over the old one. False on any failure, and
     * then the previous file is left exactly as it was.
     *
     * ⚠️ NEVER DELETE THE OLD FILE TO MAKE ROOM. The first version fell back to `file.delete()` and
     * a second rename when the rename failed; if that rename failed too, the last good snapshot was
     * gone and the next start had no backlog at all. A failed write now costs only this write.
     */
    fun write(file: File, text: String): Boolean {
        val tmp = File(file.parentFile, file.name + ".tmp")
        return try {
            FileOutputStream(tmp).use { out ->
                out.write(text.toByteArray(Charsets.UTF_8))
                out.fd.sync()
            }
            if (tmp.renameTo(file)) true else { tmp.delete(); false }
        } catch (e: Throwable) {
            try { tmp.delete() } catch (_: Throwable) { }
            false
        }
    }

    /**
     * The text to restore at start: the file, else an older build's prefs copy ([legacy]).
     *
     * ⚠️ THE PREFS COPY IS CLEARED ONLY ONCE THE FILE HOLDS IT. The first version cleared it right
     * after queueing an asynchronous write, so a write that failed (a full disk) or a process killed
     * before the write ran lost the whole pre-upgrade backlog. Now a failed move keeps the prefs
     * copy, and the next start tries again.
     */
    fun loadOrMigrate(file: File, legacy: String, clearLegacy: () -> Unit): String? {
        if (file.exists()) {
            val text = file.readText(Charsets.UTF_8)
            if (legacy.isNotBlank()) clearLegacy()   // an earlier start already moved it
            return text
        }
        if (legacy.isBlank()) return null
        if (write(file, legacy)) clearLegacy()
        return legacy
    }
}
