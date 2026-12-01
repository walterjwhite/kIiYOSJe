package dev.mind.android

/**
 * The destinations, in the order the VS Code sidebar shows them
 * (`extension/src/nav-items.ts`). The five Digest sections and the Developer
 * pair keep their group names, so the phone and the editor use the same words
 * for the same screen.
 *
 * [Area.status] says whether this build has the screen. The ones that do not
 * still open, and say so with the editor's name for the same screen, because a
 * list that quietly omits half of mind is exactly the "which device did I pick
 * up" problem this client exists to avoid.
 */
enum class AreaGroup(val id: String, val label: String) {
    Digest("digest", "Digest"),
    Developer("developer", "Developer"),
}

enum class AreaStatus {
    /** The screen is here. */
    Available,

    /** Opens an explanation of what the screen holds and where to read it today. */
    Later,
}

enum class Area(
    /** Saved by the activity to reopen the area; do not rename once shipped. */
    val id: String,
    val label: String,
    val summary: String,
    /** Where the same screen lives in the editor, as the sidebar names it. */
    val editor: String,
    val group: AreaGroup? = null,
    val status: AreaStatus = AreaStatus.Later,
) {
    Queue(
        id = "queue",
        label = "Queue",
        summary = "Drafts to approve and signals to acknowledge, in the server's order.",
        editor = "mind → Queue",
        status = AreaStatus.Available,
    ),
    Map(
        id = "map",
        label = "Map",
        summary = "Signals that auto-linking could not attach to a Goal, so they can be mapped.",
        editor = "mind → Map",
        status = AreaStatus.Available,
    ),
    DigestOverview(
        id = "digestOverview",
        label = "Overview",
        summary = "The Digest's summary: what arrived, what was filed, and what needs a decision.",
        editor = "mind → Digest → Overview",
        status = AreaStatus.Available,
        group = AreaGroup.Digest,
    ),
    DigestTimeSensitive(
        id = "digestTimeSensitive",
        label = "Time-sensitive",
        summary = "Digest rows whose deadline is close.",
        editor = "mind → Digest → Time-sensitive",
        status = AreaStatus.Available,
        group = AreaGroup.Digest,
    ),
    DigestNewSignals(
        id = "digestNewSignals",
        label = "New signals",
        summary = "Signals that arrived since the last Digest.",
        editor = "mind → Digest → New signals",
        status = AreaStatus.Available,
        group = AreaGroup.Digest,
    ),
    DigestFiled(
        id = "digestFiled",
        label = "Filed",
        summary = "Rows a Direction filed, with the reason it filed them.",
        editor = "mind → Digest → Filed",
        status = AreaStatus.Available,
        group = AreaGroup.Digest,
    ),
    DigestMoved(
        id = "digestMoved",
        label = "Removed",
        summary = "Rows moved out of the Digest, and restoring them.",
        editor = "mind → Digest → Removed",
        status = AreaStatus.Available,
        group = AreaGroup.Digest,
    ),
    Signals(
        id = "signals",
        label = "Signals",
        summary = "Every signal with its sender, subject and the Goal it is linked to.",
        editor = "mind → Signals",
        status = AreaStatus.Available,
    ),
    Directions(
        id = "directions",
        label = "Directions",
        summary = "The authored Directions, whether each is enabled, and the file it came from.",
        editor = "mind → Directions",
        status = AreaStatus.Available,
    ),
    Learnings(
        id = "learnings",
        label = "Learnings",
        summary = "Learnings, reclassification history, and proposal insights.",
        editor = "mind → Learnings",
        status = AreaStatus.Available,
    ),
    Activity(
        id = "activity",
        label = "Activity",
        summary = "What the machine did, newest first.",
        editor = "mind → Activity",
        status = AreaStatus.Available,
    ),
    Analytics(
        id = "analytics",
        label = "Analytics",
        summary = "Metric values with the explanation that belongs to each one.",
        editor = "mind → Analytics",
        status = AreaStatus.Available,
    ),
    Journal(
        id = "journal",
        label = "Journal",
        summary = "The notes timeline; adding a note needs the capture permission.",
        editor = "mind → Journal",
        status = AreaStatus.Available,
    ),
    SystemEvents(
        id = "systemEvents",
        label = "System Events",
        summary = "The raw event log, without message or prompt text.",
        editor = "mind → Developer → System Events",
        status = AreaStatus.Available,
        group = AreaGroup.Developer,
    ),
    ModelTrace(
        id = "modelTrace",
        label = "Model Trace",
        summary = "Per-step processing detail for one signal.",
        editor = "mind → Developer → Model Trace",
        status = AreaStatus.Available,
        group = AreaGroup.Developer,
    ),
    Devices(
        id = "devices",
        label = "Devices",
        summary = "This phone's name and permissions.",
        editor = "mind → Devices",
        status = AreaStatus.Available,
    ),
    Settings(
        id = "settings",
        label = "Settings",
        summary = "Server status, sending state, AI provider and quiet period, read-only.",
        editor = "mind → Settings",
        status = AreaStatus.Available,
    ),
}

/** A row in the list: a section link, or a group with the sections under it. */
sealed interface NavRow {
    data class Section(val area: Area) : NavRow

    data class Group(val group: AreaGroup, val areas: List<Area>) : NavRow
}

object Areas {
    val all: List<Area> = Area.entries

    /** Lookup by the saved or tapped id; an id this build does not know is null. */
    fun byId(id: String?): Area? = all.firstOrNull { it.id == id }

    /** The sidebar's order, groups included. */
    val rows: List<NavRow> =
        listOf(
            NavRow.Section(Area.Queue),
            NavRow.Section(Area.Map),
            NavRow.Group(
                AreaGroup.Digest,
                listOf(
                    Area.DigestOverview,
                    Area.DigestTimeSensitive,
                    Area.DigestNewSignals,
                    Area.DigestFiled,
                    Area.DigestMoved,
                ),
            ),
            NavRow.Section(Area.Signals),
            NavRow.Section(Area.Directions),
            NavRow.Section(Area.Learnings),
            NavRow.Section(Area.Activity),
            NavRow.Section(Area.Analytics),
            NavRow.Section(Area.Journal),
            NavRow.Group(AreaGroup.Developer, listOf(Area.SystemEvents, Area.ModelTrace)),
            NavRow.Section(Area.Devices),
            NavRow.Section(Area.Settings),
        )

    /** Every area exactly once, in the order the list shows it. */
    val inOrder: List<Area> =
        rows.flatMap { row ->
            when (row) {
                is NavRow.Section -> listOf(row.area)
                is NavRow.Group -> row.areas
            }
        }
}