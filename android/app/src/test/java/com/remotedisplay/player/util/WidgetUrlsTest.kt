package com.remotedisplay.player.util

import org.junit.Assert.assertEquals
import org.junit.Test

class WidgetUrlsTest {
    @Test fun `no capability adds nothing, so every other widget URL is unchanged`() {
        assertEquals("", WidgetUrls.panelFragment(null))
        assertEquals("", WidgetUrls.panelFragment(""))
    }

    @Test fun `a room display capability rides in the fragment, encoded`() {
        assertEquals("#panel=abc-_123", WidgetUrls.panelFragment("abc-_123"))
        assertEquals("#panel=a%2Bb%2Fc%3D", WidgetUrls.panelFragment("a+b/c="))
    }

    @Test fun `a slide's end rides in the fragment, alone or after the panel`() {
        assertEquals("", WidgetUrls.fragment(null, 0L))
        assertEquals("#panel=p", WidgetUrls.fragment("p", 0L))
        assertEquals("#st-end=1764600000000", WidgetUrls.fragment(null, 1764600000000L))
        assertEquals("#panel=p&st-end=1764600000000", WidgetUrls.fragment("p", 1764600000000L))
    }

    @Test fun `a slide built ahead carries the hold flag, after the panel, and no end`() {
        assertEquals("#st-hold", WidgetUrls.holdFragment(null, media = false))
        assertEquals("#st-hold=media", WidgetUrls.holdFragment("", media = true))
        assertEquals("#panel=p&st-hold", WidgetUrls.holdFragment("p", media = false))
        assertEquals("#panel=p&st-hold=media", WidgetUrls.holdFragment("p", media = true))
    }

    @Test fun `the end changes no cache key - the slide page cache matches path and query only`() {
        val srv = "https://s.example"
        val base = "$srv/api/widgets/w1/render?device=d&rev=3"
        val plain = com.remotedisplay.player.data.SlidePageCache.renderKeyOf(srv, base, "GET")
        val withEnd = com.remotedisplay.player.data.SlidePageCache.renderKeyOf(srv, base + WidgetUrls.fragment("p", 1764600000000L), "GET")
        assertEquals(plain, withEnd)
    }

    @Test fun `#660 the transparent flag is added only when the item asks for it`() {
        assertEquals("", WidgetUrls.transparentParam(false))
        assertEquals("&transparent=1", WidgetUrls.transparentParam(true))
    }

    @Test fun `#660 a cached bundle gets the server's style before head closes, else at the start`() {
        val css = WidgetUrls.TRANSPARENT_CSS
        assertEquals("<html><head><title>x</title>$css</head><body></body></html>",
            WidgetUrls.forceTransparent("<html><head><title>x</title></head><body></body></html>"))
        assertEquals("<HTML><HEAD>$css</HEAD></HTML>", WidgetUrls.forceTransparent("<HTML><HEAD></HEAD></HTML>"))
        assertEquals(css + "<p>no head</p>", WidgetUrls.forceTransparent("<p>no head</p>"))
    }
}
