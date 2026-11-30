package dev.mind.android

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue

/**
 * The app's shell: pairing when there is no session, the area list when nothing
 * is open, and one screen per area.
 *
 * The open area is kept in saveable state, so it survives rotation and process
 * death, and system back inside an area returns to the list rather than leaving
 * the app. A 401 from any screen forgets the session and returns here, to
 * pairing, with the reason.
 */
@Composable
fun MindApp(store: TokenStore) {
    var session by remember { mutableStateOf(store.session()) }
    var notice by rememberSaveable { mutableStateOf<String?>(null) }
    var openAreaId by rememberSaveable { mutableStateOf<String?>(null) }

    val current = session
    if (current == null) {
        PairScreen(
            notice = notice,
            onPaired = { paired ->
                store.save(paired)
                notice = null
                openAreaId = null
                session = paired
            },
        )
        return
    }

    val area = Navigation.fromSaved(openAreaId).openArea
    if (area == null) {
        AreaListScreen(
            session = current,
            onOpen = { open -> openAreaId = open.id },
            onUnpaired = {
                store.clear()
                openAreaId = null
                session = null
            },
        )
        return
    }

    val client = remember(current.baseUrl, current.token) {
        MindClient(current.baseUrl, current.token)
    }

    // A revoked or expired token, or one the server no longer knows. The session and
    // its cached queue go; the message is the server's, and never contains the token.
    val rejected: (MindException) -> Unit = { error ->
        store.clear()
        openAreaId = null
        notice = error.message
        session = null
    }

    val back: () -> Unit = { openAreaId = null }

    BackHandler(onBack = back)

    when (area) {
        Area.Queue -> QueueScreen(
            client = client,
            store = store,
            session = current,
            onRejected = rejected,
            onBack = back,
        )
        Area.Map -> MapScreen(client, current, rejected, back)
        Area.DigestOverview,
        Area.DigestTimeSensitive,
        Area.DigestNewSignals,
        Area.DigestFiled,
        Area.DigestMoved,
        -> DigestScreen(area, client, current, rejected, back)
        Area.Signals -> SignalsScreen(client, current, rejected, back)
        Area.Directions -> DirectionsScreen(client, current, rejected, back)
        Area.Learnings -> LearningsScreen(client, current, rejected, back)
        Area.Activity -> ActivityScreen(client, current, rejected, back)
        Area.Analytics -> AnalyticsScreen(client, current, rejected, back)
        Area.Journal -> JournalScreen(client, current, rejected, back)
        Area.SystemEvents -> SystemEventsScreen(client, current, rejected, back)
        Area.ModelTrace -> ModelTraceScreen(client, current, rejected, back)
        Area.Settings -> SettingsScreen(client, current, rejected, back)
        Area.Devices -> DevicesScreen(
            session = current,
            onUnpaired = {
                store.clear()
                openAreaId = null
                session = null
            },
            onBack = back,
        )
    }
}