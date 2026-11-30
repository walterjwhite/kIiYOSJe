package dev.mind.android

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/** The same ranges the extension's Signals screen offers. */
private val SIGNAL_RANGES = listOf(
    "today" to "Today",
    "7d" to "7 days",
    "30d" to "30 days",
    "all" to "All",
)

/**
 * Signals — the same list the editor shows: sender, subject, summary, the
 * Direction that matched, the Goal it is linked to and whether it is handled.
 * The filters are the server's range and direction filters; the phone has no
 * structured column filters, which is an interaction difference, not content.
 */
@Composable
fun SignalsScreen(
    client: MindClient,
    session: Session,
    onRejected: (MindException) -> Unit,
    onBack: () -> Unit,
) {
    var range by rememberSaveable { mutableStateOf("today") }
    var directionId by rememberSaveable { mutableStateOf<String?>(null) }
    var openSignal by rememberSaveable { mutableStateOf<String?>(null) }
    var showRanges by remember { mutableStateOf(false) }
    var showDirections by remember { mutableStateOf(false) }

    if (openSignal != null) {
        SignalDetailScreen(
            client = client,
            signalId = openSignal.orEmpty(),
            session = session,
            onRejected = onRejected,
            backLabel = "Signals",
            onBack = { openSignal = null },
        )
        return
    }

    val signals = remoteState(onRejected) { client.signals(range, directionId) }
    val directions = remoteState(onRejected) { client.directions() }
    val display = remoteState(onRejected) { client.display() }
    val shown = display.value ?: DisplaySettings(true, false, false, false)
    val directionName = directions.value?.firstOrNull { it.id == directionId }?.name
    val directionNames = directions.value.orEmpty().associate { it.id to it.name }

    AreaScaffold(
        title = Area.Signals.label,
        onBack = onBack,
        refreshing = signals.busy,
        onRefresh = { signals.refresh(); directions.refresh() },
        onResume = { signals.refresh() },
        actions = {
            TextButton(onClick = { showRanges = true }) {
                Text(SIGNAL_RANGES.firstOrNull { it.first == range }?.second ?: range)
            }
            TextButton(onClick = { showDirections = true }) { Text(directionName ?: "All directions") }
        },
    ) {
        LazyColumn(modifier = Modifier.fillMaxSize()) {
            item(key = "notices") {
                Column(modifier = Modifier.fillMaxWidth()) { ErrorNotice(signals.error) }
            }
            val list = signals.value.orEmpty()
            if (list.isEmpty()) {
                item(key = "empty") {
                    EmptyText(if (signals.busy) "Loading…" else "No signals in this range.")
                }
            }
            items(list, key = { it.id }) { signal ->
                MindCard(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(3.dp),
                    ) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(
                                signal.sender,
                                style = MaterialTheme.typography.titleSmall,
                                modifier = Modifier.weight(1f),
                            )
                            Text(ago(signal.receivedAt), style = MaterialTheme.typography.labelSmall)
                        }
                        signalSubject(signal, shown)?.let {
                            Text(it, style = MaterialTheme.typography.bodyMedium)
                        }
                        Text(
                            signal.summary ?: signal.body.replace(Regex("\\s+"), " ").take(160),
                            style = MaterialTheme.typography.bodySmall,
                        )
                        Text(
                            listOfNotNull(
                                channelLabel(signal.adapter, signal.account),
                                signal.disposition.takeIf { it.isNotBlank() },
                                directionNames[signal.directionId],
                                signal.reviewedAt?.let { "reviewed" },
                            ).joinToString(" · "),
                            style = MaterialTheme.typography.labelSmall,
                        )
                        TextButton(onClick = { openSignal = signal.id }) { Text("Open") }
                    }
                }
            }
        }
    }

    if (showRanges) {
        PickerDialog(
            title = "Range",
            options = SIGNAL_RANGES,
            onPick = { range = it; showRanges = false },
            onDismiss = { showRanges = false },
        )
    }
    if (showDirections) {
        PickerDialog(
            title = "Direction",
            options = listOf("" to "All directions") +
                directions.value.orEmpty().map { it.id to it.name },
            onPick = { id -> directionId = id.ifEmpty { null }; showDirections = false },
            onDismiss = { showDirections = false },
        )
    }
}

/**
 * One signal's detail: sender, subject, summary, body, the Direction it
 * matched, the Goal it is linked to, and the same actions the editor offers.
 * Cc, Bcc and the subject row follow the operator's display settings, and the
 * HTML body is preferred when that setting is on.
 */
@Composable
fun SignalDetailScreen(
    client: MindClient,
    signalId: String,
    session: Session,
    onRejected: (MindException) -> Unit,
    backLabel: String,
    onBack: () -> Unit,
) {
    val grants = session.grants
    val scope = rememberCoroutineScope()
    var notice by remember { mutableStateOf<String?>(null) }
    var showDirections by remember { mutableStateOf(false) }
    var showGoals by remember { mutableStateOf(false) }

    val detail = remoteState(onRejected) { client.signal(signalId) }
    val directions = remoteState(onRejected) { client.directions() }
    val goals = remoteState(onRejected) { client.goals() }
    val display = remoteState(onRejected) { client.display() }

    fun act(block: suspend () -> Unit) =
        scope.write(
            onRejected,
            { notice = it },
            { detail.refresh(); goals.refresh() },
            block,
        )

    val signal = detail.value?.signal
    val shown = display.value ?: DisplaySettings(true, false, false, false)
    val body = if (shown.preferHtmlBody) {
        htmlToText(signal?.htmlBody) ?: signal?.body.orEmpty()
    } else {
        signal?.body.orEmpty()
    }

    AreaScaffold(
        title = "Signal",
        onBack = onBack,
        backLabel = backLabel,
        refreshing = detail.busy || directions.busy,
        onRefresh = { detail.refresh(); directions.refresh(); goals.refresh(); display.refresh() },
    ) {
        LazyColumn(modifier = Modifier.fillMaxSize()) {
            item(key = "notices") {
                Column(modifier = Modifier.fillMaxWidth()) {
                    Notice(grants.notice(Grants.CAPTURE, "acknowledge, undo and clearing the review mark are hidden"))
                    Notice(grants.notice(Grants.SETTINGS, "reclassifying and linking to a goal are hidden"))
                    ErrorNotice(detail.error)
                    ErrorNotice(display.error)
                    Notice(notice)
                }
            }

            if (signal == null) {
                item(key = "none") {
                    EmptyText(if (detail.busy) "Loading…" else "This signal is no longer available.")
                }
                return@LazyColumn
            }

            item(key = "facts") {
                Column(modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) {
                    KeyValue("From", signal.sender)
                    signalSubject(signal, shown)?.let { KeyValue("Subject", it) }
                    for ((label, value) in signalRecipients(signal, shown)) KeyValue(label, value)
                    KeyValue("Channel", listOfNotNull(signal.adapter, signal.account).joinToString(" · "))
                    KeyValue("Received", stamp(signal.receivedAt))
                    KeyValue("Kind", signal.kind)
                    KeyValue("State", signal.disposition)
                    KeyValue("Direction", detail.value.directionName ?: "—")
                    KeyValue(
                        "Goal",
                        detail.value.thoughtTitle ?: detail.value.thoughtState ?: "Not linked",
                    )
                    detail.value.thoughtNextAction?.let { KeyValue("Next", it) }
                    KeyValue("Reviewed", if (signal.reviewedAt == null) "No" else stamp(signal.reviewedAt))
                }
            }

            signal.summary?.let { summary ->
                item(key = "summary-title") { SectionTitle("Summary") }
                item(key = "summary") {
                    Text(summary, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
                }
            }

            item(key = "body-title") { SectionTitle("Message") }
            item(key = "body") {
                Text(
                    body.ifBlank { "(no body)" },
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                )
            }

            item(key = "actions") {
                Row(
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    if (grants.canCapture) {
                        TextButton(onClick = { act { client.acknowledge(signal.id) } }) {
                            Text("Acknowledge")
                        }
                        if (signal.reviewedAt == null) {
                            TextButton(onClick = { act { client.markReviewed(signal.id) } }) {
                                Text("Mark reviewed")
                            }
                        } else {
                            TextButton(onClick = { act { client.clearReviewed(signal.id) } }) {
                                Text("Clear review")
                            }
                        }
                        if (signal.disposition != "new") {
                            TextButton(onClick = { act { client.undoSignal(signal.id) } }) {
                                Text("Undo decision")
                            }
                        }
                    }
                    if (grants.canChangeSettings) {
                        TextButton(onClick = { showDirections = true }) { Text("Reclassify…") }
                        if (signal.thoughtId == null) {
                            TextButton(onClick = { showGoals = true }) { Text("Link to goal…") }
                        } else {
                            TextButton(onClick = { act { client.unlinkSignal(signal.id) } }) {
                                Text("Unlink goal")
                            }
                        }
                    }
                }
            }

            val events = detail.value.events
            item(key = "trail-title") { SectionTitle("What happened") }
            if (events.isEmpty()) {
                item(key = "no-trail") { EmptyText("No recorded steps for this signal.") }
            } else {
                items(events, key = { "event:${it.id}" }) { event ->
                    Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 3.dp)) {
                        Text("${stamp(event.at)} · ${event.kind}", style = MaterialTheme.typography.labelMedium)
                        Text(event.actor, style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
        }
    }

    if (showDirections) {
        PickerDialog(
            title = "Reclassify to which Direction?",
            options = directions.value.orEmpty().map { it.id to it.name },
            onPick = { id ->
                showDirections = false
                act { client.reclassify(signalId, id) }
            },
            onDismiss = { showDirections = false },
        )
    }
    if (showGoals) {
        PickerDialog(
            title = "Link to which goal?",
            options = goals.value.orEmpty().map { it.id to it.title },
            onPick = { id ->
                showGoals = false
                act { client.linkSignal(signalId, id) }
            },
            onDismiss = { showGoals = false },
        )
    }
}