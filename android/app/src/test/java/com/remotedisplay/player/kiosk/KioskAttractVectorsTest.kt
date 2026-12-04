package com.remotedisplay.player.kiosk

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/**
 * #1006: KioskAttract.kt against shared/kiosk-attract-vectors.json, the same file the JS players
 * (server/test/kiosk-attract.test.js) and the native player are held to.
 */
class KioskAttractVectorsTest {
    private val v: JsonObject by lazy {
        val path = System.getProperty("kioskAttractVectors") ?: error("kioskAttractVectors system property not set (app/build.gradle.kts)")
        JsonParser.parseString(File(path).readText()).asJsonObject
    }

    private fun cfgString(o: JsonObject): String {
        val c = o.get("config")
        return if (c.isJsonPrimitive) c.asString else c.toString()
    }

    private fun intOrNull(o: JsonObject, k: String): Int? = o.get(k)?.takeIf { !it.isJsonNull }?.asInt

    @Test fun parse() {
        for (el in v.getAsJsonArray("parse")) {
            val o = el.asJsonObject
            val name = o.get("name").asString
            val got = AttractConfig.parse(o.get("type").asString, cfgString(o))
            val exp = o.get("expect")
            if (exp.isJsonNull) { assertEquals(name, null, got); continue }
            val e = exp.asJsonObject
            requireNotNull(got) { "$name: expected a config" }
            assertEquals(name, e.get("idleMin").asInt, got.idleMin)
            assertEquals(name, e.get("idleMs").asLong, got.idleMs)
            assertEquals(name, e.get("playlistId").asString, got.playlistId)
            assertEquals(name, intOrNull(e, "quietStart"), got.quietStart)
            assertEquals(name, intOrNull(e, "quietEnd"), got.quietEnd)
        }
    }

    @Test fun quiet() {
        for (el in v.getAsJsonArray("quiet")) {
            val o = el.asJsonObject
            val cfg = AttractConfig(1, 60_000L, "p", intOrNull(o, "start"), intOrNull(o, "end"))
            assertEquals(o.get("name").asString, o.get("expect").asBoolean, AttractConfig.inQuietHours(cfg, o.get("minute").asInt))
        }
    }

    @Test fun clock() {
        for (el in v.getAsJsonArray("clock")) {
            val o = el.asJsonObject
            val name = o.get("name").asString
            val cfg = requireNotNull(AttractConfig.parse("webpage", cfgString(o))) { "$name: config parses" }
            val c = AttractClock(cfg)
            for ((i, sEl) in o.getAsJsonArray("steps").withIndex()) {
                val s = sEl.asJsonObject
                val t = s.get("t").asLong
                val label = "$name step $i"
                val got: String? = when (s.get("op").asString) {
                    "reset" -> { c.reset(t); null }
                    "touch" -> c.touch(t).name.lowercase()
                    "tick" -> c.tick(t, s.get("min").asInt, s.get("blocked")?.asBoolean ?: false).name.lowercase()
                    else -> error("$label: unknown op")
                }
                s.get("expect")?.let { assertEquals(label, it.asString, got) }
                s.get("active")?.let { assertEquals("$label active", it.asBoolean, c.active) }
            }
        }
    }
}
