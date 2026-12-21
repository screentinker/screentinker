package com.remotedisplay.player.data

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class MediaStorageTest {
    @get:Rule val tmp = TemporaryFolder()

    private val internal = File("/data/app/files")
    private fun vol(path: String, removable: Boolean, mounted: Boolean = true, free: Long = 0L) =
        MediaStorage.Volume(File(path), removable, mounted, free)

    @Test fun internalSettingIgnoresDrives() {
        val c = MediaStorage.choose(MediaStorage.INTERNAL, internal, listOf(vol("/mnt/usb", true, free = 9_000)))
        assertEquals(MediaStorage.INTERNAL, c.kind)
        assertEquals(File(internal, "content_cache"), c.dir)
    }

    @Test fun externalPicksTheMountedRemovableVolumeWithMostRoom() {
        val c = MediaStorage.choose(MediaStorage.EXTERNAL, internal, listOf(
            vol("/storage/emulated/0/Android/data/x/files", removable = false, free = 99_000), // primary: never
            vol("/storage/AAAA/Android/data/x/files", removable = true, free = 1_000),
            vol("/storage/BBBB/Android/data/x/files", removable = true, free = 5_000),
            vol("/storage/CCCC/Android/data/x/files", removable = true, mounted = false, free = 50_000),
        ))
        assertEquals(MediaStorage.EXTERNAL, c.kind)
        assertEquals(File("/storage/BBBB/Android/data/x/files/content_cache"), c.dir)
    }

    @Test fun externalWithNoDriveFallsBackToInternal() {
        val c = MediaStorage.choose(MediaStorage.EXTERNAL, internal, listOf(vol("/storage/emulated/0", removable = false)))
        assertEquals(MediaStorage.INTERNAL, c.kind)
    }

    @Test fun unknownSettingIsInternal() {
        assertEquals(MediaStorage.INTERNAL, MediaStorage.normalize("usb"))
        assertEquals(MediaStorage.INTERNAL, MediaStorage.normalize(null))
        assertEquals(MediaStorage.EXTERNAL, MediaStorage.normalize("external"))
    }

    @Test fun contentBytesCountsEachIdOnceAcrossZonesAndTriggers() {
        val payload = JSONObject()
            .put("assignments", JSONArray()
                .put(JSONObject().put("content_id", "a").put("file_size", 100))
                .put(JSONObject().put("content_id", "a").put("file_size", 100))   // same item twice
                .put(JSONObject().put("content_id", "web").put("remote_url", "https://x")) // no size
                .put(JSONObject().put("content_id", "b").put("file_size", 50)))
            .put("zones", JSONArray().put(JSONObject().put("assignments", JSONArray()
                .put(JSONObject().put("content_id", "c").put("file_size", 25)))))
            .put("triggers", JSONArray().put(JSONObject().put("items", JSONArray()
                .put(JSONObject().put("content_id", "b").put("file_size", 50)))))
        assertEquals(175L, MediaStorage.contentBytesOf(payload))
    }

    @Test fun emptyOthersLeavesTheActiveFolderAlone() {
        val a = tmp.newFolder("internal", "content_cache")
        val b = tmp.newFolder("usb", "content_cache")
        File(a, "x.mp4").writeBytes(ByteArray(10))
        File(b, "y.mp4").writeBytes(ByteArray(20))
        val freed = MediaStorage.emptyOthers(listOf(a, b), b)
        assertEquals(10L, freed)
        assertFalse(File(a, "x.mp4").exists())
        assertTrue(File(b, "y.mp4").exists())
        assertEquals(20L, MediaStorage.dirBytes(b))
    }

    @Test fun janitorRelocatesAndMeasuresTheNewFolder() {
        val a = tmp.newFolder("a"); val b = tmp.newFolder("b")
        val j = CacheJanitor(a, freeBytes = { 10L * 1024 * 1024 * 1024 }, totalBytes = { 20L * 1024 * 1024 * 1024 })
        File(b, "old.mp4").writeBytes(ByteArray(5))
        j.relocate(b)
        assertEquals(b, j.dir)
        // Not referenced, low space is false and grace has not run: kept, but tracked in the new folder.
        j.sweep(setOf("other"))
        assertTrue(File(b, "old.mp4").exists())
        assertTrue(File(b, ".unreferenced").exists())
    }
}
