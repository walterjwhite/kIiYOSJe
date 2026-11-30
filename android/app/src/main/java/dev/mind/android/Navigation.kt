package dev.mind.android

/**
 * Which area is open, as the value the activity saves.
 *
 * The open area is stored as its id, not as the enum, so a saved bundle from a
 * build with a different set of areas restores to the list instead of failing to
 * restore. That is what makes rotation and process death safe: the system hands
 * back the id it saved, and [fromSaved] maps it to an area this build knows.
 */
data class Navigation(val openAreaId: String? = null) {
    val openArea: Area? get() = Areas.byId(openAreaId)

    val atList: Boolean get() = openArea == null

    fun open(area: Area): Navigation = Navigation(area.id)

    /** Back always lands on the list; from an area it never leaves the app. */
    fun back(): Navigation = Navigation(null)

    companion object {
        fun fromSaved(id: String?): Navigation = Navigation(Areas.byId(id)?.id)
    }
}