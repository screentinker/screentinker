package com.remotedisplay.player.player

import org.json.JSONObject
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * #977: ScheduleEval.playWhenOk is the one play_when gate. ZoneManager (zone items and campaign
 * steps) had none, so a data condition never skipped anything in a zone or a campaign; the
 * full-screen playlist and the wall each had their own copy. These are the cases from the issue.
 */
class PlayWhenTest {

    private val cond = """{"slug":"karte","path":"angebot","op":"truthy"}"""

    @Test fun layoutStepWithAnEmptyOfferIsSkipped() {
        // A layout step as the server now sends it: the layout item's condition and its bag.
        val step = JSONObject("""{"type":"layout","duration_sec":10,"play_when":$cond,"_ds":{"angebot":"","preis":4.5}}""")
        assertFalse(ScheduleEval.playWhenOk(step))
    }

    @Test fun anOfferPlays() {
        assertTrue(ScheduleEval.playWhenOk(JSONObject("""{"play_when":$cond,"_ds":{"angebot":"Suppe"}}""")))
    }

    @Test fun zoneItemWithItsOwnConditionIsSkipped() {
        val item = JSONObject("""{"content_id":"c1","zone_id":"z","play_when":$cond,"_ds":{"angebot":""}}""")
        assertFalse(ScheduleEval.playWhenOk(item))
    }

    @Test fun noConditionPlays() {
        assertTrue(ScheduleEval.playWhenOk(JSONObject("""{"content_id":"c1"}""")))
    }

    @Test fun noDataFailsOpen() {
        // The documented rule: a missing bag plays rather than blanking the screen.
        assertTrue(ScheduleEval.playWhenOk(JSONObject("""{"play_when":$cond}""")))
        assertTrue(ScheduleEval.playWhenOk(JSONObject("""{"play_when":$cond,"_ds":null}""")))
    }

    @Test fun tagAndMetaConditionsReadTheItem() {
        val tag = """{"type":"tag","op":"has","value":"Lunch"}"""
        assertTrue(ScheduleEval.playWhenOk(JSONObject("""{"play_when":$tag,"tags":["lunch"]}""")))
        assertFalse(ScheduleEval.playWhenOk(JSONObject("""{"play_when":$tag,"tags":["dinner"]}""")))
        val meta = """{"type":"meta","path":"price","op":"gt","value":"3"}"""
        assertTrue(ScheduleEval.playWhenOk(JSONObject("""{"play_when":$meta,"meta":{"price":4.5}}""")))
        assertFalse(ScheduleEval.playWhenOk(JSONObject("""{"play_when":$meta,"meta":{"price":2}}""")))
    }
}
