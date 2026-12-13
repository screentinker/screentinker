package com.remotedisplay.player.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * QA pass 4 devices-3: hiding the server URL section left the field focused and the soft keyboard
 * open over the pairing code on Android 7. See HiddenInput.
 */
class HiddenInputTest {
    private class FakeField(var focused: Boolean) : HiddenInput.Field {
        val calls = mutableListOf<String>()
        override fun hasFocus() = focused
        override fun clearFocus() { calls.add("clearFocus"); focused = false }
        override fun closeKeyboard() { calls.add("closeKeyboard") }
    }

    @Test
    fun hidingTheSectionReleasesTheFocusedField() {
        val f = FakeField(focused = true)
        assertTrue(HiddenInput.release(f, wasShown = true))
        assertEquals(listOf("clearFocus", "closeKeyboard"), f.calls)
        assertFalse(f.focused)
    }

    @Test
    fun aJustHiddenSectionClosesTheKeyboardEvenWithoutFocus() {
        // The keyboard can outlive the focus (Android 7): close it whenever the section goes.
        val f = FakeField(focused = false)
        assertTrue(HiddenInput.release(f, wasShown = true))
        assertTrue(f.calls.contains("closeKeyboard"))
    }

    @Test
    fun anAlreadyHiddenSectionIsLeftAlone() {
        // The re-pair countdown hides the section every second; nothing to do after the first time.
        val f = FakeField(focused = false)
        assertFalse(HiddenInput.release(f, wasShown = false))
        assertTrue(f.calls.isEmpty())
    }

    @Test
    fun aFieldThatStillHasFocusIsReleasedEvenIfTheSectionWasHidden() {
        val f = FakeField(focused = true)
        assertTrue(HiddenInput.release(f, wasShown = false))
        assertEquals(listOf("clearFocus", "closeKeyboard"), f.calls)
    }

    @Test
    fun provisioningHidesTheServerSectionOnlyThroughTheHelper() {
        val src = File("src/main/java/com/remotedisplay/player/ProvisioningActivity.kt").readText()
        assertEquals("every hide goes through hideServerSection", 1, Regex("""serverSection\.visibility = View\.GONE""").findAll(src).count())
        assertTrue(src.contains("HiddenInput.release(com.remotedisplay.player.ui.HiddenInput.of(serverUrlInput), wasShown)"))
        val manifest = File("src/main/AndroidManifest.xml").readText()
        assertTrue("the keyboard does not open by itself as the window gains focus (it can after the field is hidden)",
            Regex("""android:name="\.ProvisioningActivity"[^>]*android:windowSoftInputMode="stateHidden"""").containsMatchIn(manifest))
        assertTrue("the pairing screen hides it", Regex("""private fun showPairingIfReady\(\) \{[\s\S]*?hideServerSection\(\)""").containsMatchIn(src))
    }
}
