package com.remotedisplay.player.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * #1116: the one-shot `st-config.json` that ADB / USB operators can drop in before first launch.
 *
 * The file may carry only a server URL and an optional display name. These tests hold the parse
 * rules (malformed JSON, wrong scheme, missing URL) and the apply rule (never overwrite an existing
 * identity), so a planted or stale file cannot move a configured screen to another server.
 */
class StConfigTest {

    @Test fun `a valid file yields a normalized URL and an optional name`() {
        val values = StConfig.parse(
            """{ "server_url": " https://signage.example.com/ ", "device_name": " Lobby-1 " }"""
        )
        assertEquals("https://signage.example.com", values?.serverUrl)
        assertEquals("Lobby-1", values?.deviceName)
    }

    @Test fun `device name is optional`() {
        val values = StConfig.parse("""{ "server_url": "http://10.0.0.5:3001" }""")
        assertEquals("http://10.0.0.5:3001", values?.serverUrl)
        assertNull(values?.deviceName)
    }

    @Test fun `a blank device name is treated as absent`() {
        val values = StConfig.parse("""{ "server_url": "http://srv:3001", "device_name": "   " }""")
        assertNull(values?.deviceName)
    }

    @Test fun `malformed JSON is ignored`() {
        assertNull(StConfig.parse("""{ "server_url": "http://srv:3001" """))
        assertNull(StConfig.parse("not json at all"))
        assertNull(StConfig.parse("[]"))
    }

    @Test fun `an empty file is ignored`() {
        assertNull(StConfig.parse(null))
        assertNull(StConfig.parse(""))
        assertNull(StConfig.parse("   \n\t "))
    }

    @Test fun `a missing or blank server url is ignored`() {
        assertNull(StConfig.parse("""{ "device_name": "Lobby-1" }"""))
        assertNull(StConfig.parse("""{ "server_url": "" }"""))
        assertNull(StConfig.parse("""{ "server_url": "   " }"""))
    }

    @Test fun `only http and https URLs are accepted`() {
        for (url in listOf(
            "ftp://srv/file",
            "file:///sdcard/config",
            "content://example/config",
            "javascript:alert(1)",
            "srv:3001",
            "//srv:3001",
            "http://",
            "https://",
        )) {
            assertNull("expected $url to be ignored", StConfig.parse("""{ "server_url": "$url" }"""))
        }
        assertTrue(StConfig.parse("""{ "server_url": "http://srv:3001" }""") != null)
        assertTrue(StConfig.parse("""{ "server_url": "https://srv" }""") != null)
        assertTrue(StConfig.parse("""{ "server_url": "HTTPS://srv" }""") != null)
    }

    @Test fun `a configured or paired screen is never overwritten`() {
        assertFalse(StConfig.mayApply(serverUrl = "https://srv", deviceId = "", isPaired = false))
        assertFalse(StConfig.mayApply(serverUrl = "", deviceId = "dev-1", isPaired = false))
        assertFalse(StConfig.mayApply(serverUrl = "", deviceId = "", isPaired = true))
        assertFalse(StConfig.mayApply(serverUrl = "https://srv", deviceId = "dev-1", isPaired = true))
    }

    @Test fun `a fresh screen may apply the file`() {
        assertTrue(StConfig.mayApply(serverUrl = "", deviceId = "", isPaired = false))
    }
}
