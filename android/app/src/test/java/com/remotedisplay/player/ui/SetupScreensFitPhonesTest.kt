package com.remotedisplay.player.ui

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * QA pass 3, players-5: the setup and server-URL screens had fixed 420dp/400dp widths, wider than a
 * portrait phone (about 411dp on the API 24 emulator), so labels and buttons were cut off. They now
 * fill the width up to a maximum (MaxWidthLinearLayout). Source-level, like the other layout checks.
 */
class SetupScreensFitPhonesTest {
    private fun layout(name: String) = File("src/main/res/layout/$name").readText()

    @Test
    fun noFixedWidthWiderThanAPhone() {
        for (name in listOf("activity_setup.xml", "activity_provisioning.xml")) {
            val xml = layout(name)
            assertFalse("$name: a fixed width of 360dp or more", Regex("""android:layout_width="(3[6-9]\d|[4-9]\d\d|\d{4,})dp"""").containsMatchIn(xml))
            assertTrue("$name: capped with MaxWidthLinearLayout", xml.contains("com.remotedisplay.player.ui.MaxWidthLinearLayout"))
        }
    }
}
