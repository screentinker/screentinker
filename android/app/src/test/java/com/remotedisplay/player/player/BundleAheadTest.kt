package com.remotedisplay.player.player

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BundleAheadTest {
    @Test fun onlyTheStubsFetchIsAnswered() {
        assertTrue(BundleAhead.isRequest("GET", "https", BundleAhead.HOST))
        assertFalse(BundleAhead.isRequest("POST", "https", BundleAhead.HOST))
        assertFalse(BundleAhead.isRequest("GET", "http", BundleAhead.HOST))
        assertFalse(BundleAhead.isRequest("GET", "https", "example.com"))
        assertFalse(BundleAhead.isRequest(null, "https", BundleAhead.HOST))
    }

    @Test fun theStubIsSmallAndFetchesItsOwnDocument() {
        val stub = BundleAhead.stub("abc123")
        assertTrue(stub.length < 512)
        assertTrue(stub.contains("\"https://${BundleAhead.HOST}/abc123\""))
        assertTrue(stub.contains("document.write"))
        assertTrue(stub.contains("${BundleAhead.BRIDGE}.written(\"abc123\")"))
    }

    @Test fun nothingCountsAsServedBeforeTheFetch() {
        BundleAhead.prepare("t1") { ByteArray(3) }
        assertFalse(BundleAhead.served("t1"))
        BundleAhead.clear()
        assertFalse(BundleAhead.served("t1"))
    }
}
