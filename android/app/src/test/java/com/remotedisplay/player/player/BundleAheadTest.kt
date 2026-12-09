package com.remotedisplay.player.player

import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BundleAheadTest {
    @After fun reset() = BundleAhead.clear()

    @Test fun onlyTheStubsFetchIsAnswered() {
        assertTrue(BundleAhead.isRequest("GET", "https", BundleAhead.HOST))
        assertFalse(BundleAhead.isRequest("POST", "https", BundleAhead.HOST))
        assertFalse(BundleAhead.isRequest("GET", "http", BundleAhead.HOST))
        assertFalse(BundleAhead.isRequest("GET", "https", "example.com"))
        assertFalse(BundleAhead.isRequest(null, "https", BundleAhead.HOST))
    }

    @Test fun theStubIsSmallFetchesItsOwnDocumentAndSaysWhenWritten() {
        val stub = BundleAhead.stub("abc123")
        assertTrue(stub.length < 512)
        assertTrue(stub.contains("\"https://${BundleAhead.HOST}/abc123\""))
        assertTrue(stub.contains("document.write"))
        assertTrue(stub.contains("${BundleAhead.BRIDGE}.written(\"abc123\")"))
    }

    @Test fun theDocumentIsServedOnceAndOnlyForItsId() {
        val bytes = "<html>x</html>".toByteArray()
        BundleAhead.prepare("t1") { bytes }
        assertFalse(BundleAhead.served("t1"))
        assertNull(BundleAhead.answer("other"))
        assertNull(BundleAhead.answer(null))
        assertArrayEquals(bytes, BundleAhead.answer("t1"))
        assertTrue(BundleAhead.served("t1"))
        assertNull(BundleAhead.answer("t1"))   // served once
    }

    @Test fun aFailedBuildAnswersNothingAndIsNotServed() {
        BundleAhead.prepare("t2") { throw IllegalStateException("boom") }
        assertNull(BundleAhead.answer("t2"))
        assertFalse(BundleAhead.served("t2"))
    }

    @Test fun aNewerPrepareIsNotOverwrittenByTheOlderAnswer() {
        val gate = java.util.concurrent.CountDownLatch(1)
        BundleAhead.prepare("old") { gate.await(); "old".toByteArray() }
        val answered = java.util.concurrent.atomic.AtomicReference<ByteArray?>()
        val io = Thread { answered.set(BundleAhead.answer("old")) }.apply { start() }
        Thread.sleep(100)
        BundleAhead.prepare("new") { "new".toByteArray() }   // in between, on the main thread
        gate.countDown()
        io.join(5_000)
        assertNull(answered.get())                 // the old one lost the race and was not served
        assertFalse(BundleAhead.served("old"))
        assertArrayEquals("new".toByteArray(), BundleAhead.answer("new"))
    }

    @Test fun clearedMeansNothingToServe() {
        BundleAhead.prepare("t3") { ByteArray(3) }
        BundleAhead.clear()
        assertNull(BundleAhead.answer("t3"))
        assertFalse(BundleAhead.served("t3"))
    }

    @Test fun bundlesWithMediaOfTheirOwnAreRecognised() {
        listOf(
            "<video src=a.mp4 autoplay></video>",
            "<AUDIO src=a.mp3>",
            "< iframe src=https://example.com>",
            "<embed src=x>",
            "<object data=x>",
            "<script>new Audio('a.mp3').play()</script>",
            "<script>var c=new (window.AudioContext||window.webkitAudioContext)()</script>",
            "<script>speechSynthesis.speak(u)</script>",
            "<script>navigator.mediaDevices.getUserMedia({video:true})</script>",
            "<script>var ms=new MediaSource()</script>",
            "<script>document.createElement('video')</script>",
            "<script>document.createElement( \"iframe\" )</script>",
        ).forEach { assertTrue(it, BundleAhead.holdsMedia(it)) }
    }

    @Test fun ordinaryBundlesAreNot() {
        listOf(
            "<!doctype html><html><head><style>.video-title{}</style></head><body><img src=data:x><p>audio guide</p></body></html>",
            "<div class=\"objective\">weather</div><script>fetch('/api')</script>",
            "",
        ).forEach { assertFalse(it, BundleAhead.holdsMedia(it)) }
    }
}
