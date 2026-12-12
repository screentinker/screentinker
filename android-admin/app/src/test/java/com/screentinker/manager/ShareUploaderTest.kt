package com.screentinker.manager

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Member groups: the Gallery share reads the hidden pages from GET /api/auth/me. */
class ShareUploaderTest {
    @Test fun readsHiddenPages() {
        val hidden = ShareUploader.hiddenFrom("""{"id":"u1","hidden_pages":["content","layouts"]}""")
        assertEquals(setOf("content", "layouts"), hidden)
    }

    @Test fun nothingHiddenWhenAbsentOrBroken() {
        assertTrue(ShareUploader.hiddenFrom("""{"id":"u1"}""").isEmpty())
        assertTrue(ShareUploader.hiddenFrom("not json").isEmpty())
        assertTrue(ShareUploader.hiddenFrom("""{"hidden_pages":"content"}""").isEmpty())
    }
}
