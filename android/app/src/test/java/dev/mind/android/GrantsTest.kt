package dev.mind.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What the phone offers is decided before a request is made, so a missing
 * permission is an explanation rather than a refusal after a tap.
 */
class GrantsTest {

    @Test
    fun `each permission is read from the token's scopes`() {
        val grants = Grants.of(setOf(Grants.READ, Grants.CAPTURE, Grants.RENDER))

        assertTrue(grants.canRead)
        assertTrue(grants.canCapture)
        assertTrue(grants.canRender)
        assertFalse(grants.canSend)
        assertFalse(grants.canChangeSettings)
    }

    @Test
    fun `a granted permission has nothing to explain`() {
        assertNull(Grants.of(setOf(Grants.SEND)).notice(Grants.SEND, "Approve is hidden"))
    }

    @Test
    fun `a missing permission says what is hidden and where to grant it`() {
        val notice = Grants.of(setOf(Grants.READ))
            .notice(Grants.SEND, "Approve and Discard are hidden")

        assertNotNull(notice)
        assertEquals(
            "This phone does not have the 'send' permission, so Approve and Discard are hidden. " +
                Grants.WHERE,
            notice,
        )
        assertTrue(notice!!.contains("VS Code → mind → Devices"))
    }

    @Test
    fun `a session with no scopes offers nothing that writes`() {
        val grants = Session("http://127.0.0.1:8787", "t0ken", emptySet(), "Pixel").grants

        assertFalse(grants.canCapture)
        assertFalse(grants.canSend)
        assertEquals(Grants.none, grants)
    }
}