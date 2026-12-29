package com.remotedisplay.player.trust

/** Test keys only: the samples in trust-vectors.json and trust-review.json are signed with them, so the tests do not depend on the real keys. */
object LabKeys {
    const val EMERGENCY = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEMGJoRA0icUqa3wRjLbqVizeBkl9yCMZiC4+zGeHV+065ZFP+HJx6qVqYxMhQr/Jvm9T+Ioe3+txZzdKPn7TZVw=="
    val RELEASE = listOf("MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE8bkKe0nkmyJZeGtHt/E5jjqiy7R4LD/eG904Ay9oAl7wqWCcJZMUJmMWCvOhs30lxLVRd8xdHlqe08/dCW3nug==",
        "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAENGV3FPBNmBQnRnLA4TRCqlOpCUVKtoI9EqdPJpDYGWOVbJWBtNo243ZN6R8iQWgC9h//5vGV+fJKaKidThskRA==") // main, spare
}
