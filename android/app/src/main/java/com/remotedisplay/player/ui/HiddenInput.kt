package com.remotedisplay.player.ui

import android.content.Context
import android.view.View
import android.view.inputmethod.InputMethodManager

/**
 * QA pass 4 devices-3: on Android 7 the setup screen's server URL field took focus at start and the
 * system opened the soft keyboard for it. When the pairing code replaced the URL section, the
 * section went GONE but the field kept focus and the keyboard stayed up over the bottom half of
 * the pairing screen. Hiding a section that holds a text field now also takes focus off the field
 * and closes the keyboard. The window can gain focus (and the system open the keyboard) after the
 * section is already hidden, so the activity is also stateHidden in the manifest.
 *
 * The decision is plain Kotlin over [Field] so it is unit tested without a device; [of] adapts a
 * real view.
 */
object HiddenInput {
    /** What hiding needs from the field: its focus, and the keyboard it may have opened. */
    interface Field {
        fun hasFocus(): Boolean
        fun clearFocus()
        fun closeKeyboard()
    }

    /**
     * Call after hiding the section that holds the field. [wasShown]: the section was visible
     * before. Releases focus and closes the keyboard when the section was just hidden or the field
     * still holds focus; a section that was already hidden is left alone (the re-pair countdown
     * hides it again every second). Returns true when it released anything.
     */
    fun release(field: Field, wasShown: Boolean): Boolean {
        if (!wasShown && !field.hasFocus()) return false
        field.clearFocus()
        field.closeKeyboard()
        return true
    }

    /** A real view as a [Field]: InputMethodManager.hideSoftInputFromWindow closes its keyboard. */
    fun of(view: View): Field = object : Field {
        override fun hasFocus() = view.hasFocus()
        override fun clearFocus() = view.clearFocus()
        override fun closeKeyboard() {
            val imm = view.context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
            imm?.hideSoftInputFromWindow(view.windowToken, 0)
        }
    }
}
