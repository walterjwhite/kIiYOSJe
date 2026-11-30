package dev.mind.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Rotation and process death hand back a saved id; back always lands on the list. */
class NavigationTest {

    @Test
    fun `the app starts on the area list`() {
        val navigation = Navigation()

        assertTrue(navigation.atList)
        assertNull(navigation.openArea)
    }

    @Test
    fun `opening an area shows it and back returns to the list`() {
        val opened = Navigation().open(Area.Signals)

        assertEquals(Area.Signals, opened.openArea)
        assertEquals(Navigation(), opened.back())
    }

    @Test
    fun `a saved area reopens after rotation`() {
        assertEquals(Area.DigestFiled, Navigation.fromSaved("digestFiled").openArea)
    }

    @Test
    fun `a saved id this build does not know falls back to the list`() {
        assertTrue(Navigation.fromSaved("digestFiledFromAFutureBuild").atList)
    }

    @Test
    fun `opening the same area twice is the same state`() {
        assertEquals(Navigation(Area.Queue.id), Navigation().open(Area.Queue).open(Area.Queue))
    }
}