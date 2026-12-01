package dev.mind.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The list is the phone's claim about what mind contains, so it is pinned to the
 * extension's sidebar (`extension/src/nav-items.ts`). A screen added on one
 * surface and forgotten on the other fails here.
 */
class AreasTest {

    @Test
    fun `the sidebar lists the extension's areas in the extension's order`() {
        assertEquals(
            listOf(
                "queue",
                "map",
                "digestOverview",
                "digestTimeSensitive",
                "digestNewSignals",
                "digestFiled",
                "digestMoved",
                "signals",
                "directions",
                "learnings",
                "activity",
                "analytics",
                "journal",
                "systemEvents",
                "modelTrace",
                "devices",
                "settings",
            ),
            Areas.inOrder.map { it.id },
        )
    }

    @Test
    fun `every area appears exactly once`() {
        assertEquals(Area.entries.toList(), Areas.inOrder)
        assertEquals(Area.entries.size, Area.entries.map { it.id }.toSet().size)
    }

    @Test
    fun `a grouped row holds only areas of its own group`() {
        Areas.rows.filterIsInstance<NavRow.Group>().forEach { row ->
            assertTrue(row.areas.isNotEmpty())
            row.areas.forEach { assertEquals(row.group, it.group) }
        }
    }

    @Test
    fun `an id resolves back to its area`() {
        Area.entries.forEach { assertEquals(it, Areas.byId(it.id)) }
    }

    @Test
    fun `an id this build does not know is not an area`() {
        assertNull(Areas.byId("digestArchive"))
        assertNull(Areas.byId(null))
    }

    @Test
    fun `every area is built, not a placeholder`() {
        Area.entries.forEach { assertEquals(AreaStatus.Available, it.status) }
    }

    @Test
    fun `an area without a screen still says what it holds and where to read it`() {
        Area.entries.filter { it.status == AreaStatus.Later }.forEach { area ->
            assertTrue(area.summary.isNotBlank())
            assertTrue(area.editor.startsWith("mind → "))
        }
    }
}