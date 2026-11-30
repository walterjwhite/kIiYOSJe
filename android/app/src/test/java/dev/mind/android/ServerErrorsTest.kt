package dev.mind.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The server's `{ error, code }` body is the operator-facing wording; anything
 * that is not that shape is not repeated, and the token never appears.
 */
class ServerErrorsTest {

    @Test
    fun `a 403 uses the server's own wording`() {
        val refusal = ServerErrors.forStatus(
            403,
            """{ "error": "device 'Pixel' does not have the 'send' permission" }""",
        )

        assertEquals("device 'Pixel' does not have the 'send' permission", refusal.message)
        assertEquals(403, refusal.status)
        assertFalse(refusal.unauthorized)
    }

    @Test
    fun `a 403 without wording still says the request was refused`() {
        assertEquals(
            "The server refused this request (403).",
            ServerErrors.forStatus(403, "").message,
        )
    }

    @Test
    fun `a 401 returns to pairing and never repeats the body`() {
        val refusal = ServerErrors.forStatus(401, """{ "error": "token t0ken-123 is unknown" }""")

        assertTrue(refusal.unauthorized)
        assertEquals(ServerErrors.PAIR_AGAIN, refusal.message)
        assertFalse(refusal.message.contains("t0ken-123"))
    }

    @Test
    fun `a body that is not the documented shape is not echoed`() {
        val refusal = ServerErrors.forStatus(502, "<html>Bad gateway at proxy.internal</html>")

        assertEquals("The server answered 502.", refusal.message)
        assertFalse(refusal.message.contains("proxy.internal"))
    }

    @Test
    fun `a server error names its own status when the body is empty`() {
        assertEquals("The server answered 500.", ServerErrors.forStatus(500, "{}").message)
    }
}