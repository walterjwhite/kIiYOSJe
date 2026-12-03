package dev.mind.android

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/** The same ranges the extension's Digest and Signals screens offer. */
private val DIGEST_RANGES = listOf(
    "1h" to "Last hour",
    "4h" to "Last 4 hours",
    "12h" to "Last 12 hours",
    "today" to "Today",
    "7d" to "7 days",
    "30d" to "30 days",
    "all" to "All",
)

/** The five destinations the sidebar's Digest group has. */
private enum class DigestSection(val area: Area) {
    Overview(Area.DigestOverview),
    TimeSensitive(Area.DigestTimeSensitive),
    NewSignals(Area.DigestNewSignals),
    Filed(Area.DigestFiled),
    Removed(Area.DigestMoved),
}

/**
 * The Digest, one destination per sidebar section. Every section is here, and
 * the Overview shows the same four parts the editor's Overview does:
 * Time-sensitive, New signals, Filed and Removed.
 *
 * The writes are the editor's: acknowledge, mark read, unfile, dismiss,
 * restore, and the model summary. A control whose permission is missing is
 * absent with one line saying which permission, and the server's own refusal is
 * shown if it disagrees.
 */
@Composable
fun DigestScreen(
    area: Area,
    client: MindClient,
    session: Session,
    onRejected: (MindException) -> Unit,
    onBack: () -> Unit,
) {
    val section = DigestSection.entries.firstOrNull { it.area == area } ?: DigestSection.Overview
    val grants = session.grants
    val scope = rememberCoroutineScope()
    var notice by remember { mutableStateOf<String?>(null) }
    var openSignal by rememberSaveable { mutableStateOf<String?>(null) }
    var range by rememberSaveable { mutableStateOf("all") }
    var showRanges by remember { mutableStateOf(false) }

    if (openSignal != null) {
        SignalDetailScreen(
            client = client,
            signalId = openSignal.orEmpty(),
            session = session,
            onRejected = onRejected,
            backLabel = area.label,
            onBack = { openSignal = null },
        )
        return
    }

    // key(range) reloads the payload when the picker changes the window; the
    // window narrows the signal-derived sections server-side, same as the editor.
    val digest = key(range) { remoteState(onRejected) { client.digest(range) } }
    val moves = remoteState(onRejected) { client.resolutions() }
    val display = remoteState(onRejected) { client.display() }
    val shown = display.value ?: DisplaySettings(true, false, false, false)

    fun act(block: suspend () -> Unit) =
        scope.write(
            onRejected,
            { notice = it },
            { digest.refresh(); moves.refresh() },
            block,
        )

    val dismiss: (String) -> Unit = { id -> act { client.dismissDigest(listOf(id)) } }
    val acknowledge: (String) -> Unit = { signalId -> act { client.acknowledge(signalId) } }
    val unfile: (String) -> Unit = { signalId -> act { client.unfile(signalId) } }
    val read: (String) -> Unit = { signalId -> act { client.readDigest(listOf(signalId)) } }
    val restore: (String) -> Unit = { id -> act { client.resolution(id, "restore") } }
    val clear: (String) -> Unit = { id -> act { client.dismissDigest(listOf(id)) } }

    AreaScaffold(
        title = area.label,
        onBack = onBack,
        refreshing = digest.busy || moves.busy,
        onRefresh = { digest.refresh(); moves.refresh(); display.refresh() },
        onResume = { digest.refresh() },
        actions = {
            TextButton(onClick = { showRanges = true }) {
                Text(DIGEST_RANGES.firstOrNull { it.first == range }?.second ?: range)
            }
            if (section == DigestSection.Overview) {
                TextButton(
                    enabled = grants.canRender,
                    onClick = {
                        scope.write(
                            onRejected,
                            { notice = it },
                            { digest.refresh() },
                        ) {
                            val count = client.summarizeDigest()
                            notice = if (count == 0) {
                                "Nothing was summarized — no model is configured, or nothing needed it."
                            } else {
                                "Summarized $count item${if (count == 1) "" else "s"}."
                            }
                        }
                    },
                ) { Text("Summarize") }
                TextButton(
                    enabled = grants.canCapture,
                    onClick = { act { client.readDigest(emptyList()) } },
                ) { Text("Mark all read") }
            }
        },
    ) {
        LazyColumn(modifier = Modifier.fillMaxSize()) {
            item(key = "notices") {
                Column(modifier = Modifier.fillMaxWidth()) {
                    Notice(grants.notice(Grants.CAPTURE, "acknowledge, mark read, unfile and dismiss are hidden"))
                    Notice(grants.notice(Grants.RENDER, "the Digest summary is hidden"))
                    ErrorNotice(digest.error)
                    ErrorNotice(moves.error)
                    Notice(notice)
                }
            }

            val payload = digest.value
            if (payload == null) {
                item(key = "loading") {
                    EmptyText(if (digest.busy) "Loading…" else "The Digest could not be read.")
                }
                return@LazyColumn
            }

            if (section == DigestSection.Overview) {
                item(key = "counts") {
                    Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
                        Text(
                            "${payload.total} filed · ${payload.timeSensitive.size} time-sensitive · " +
                                "${payload.newSignals.size} new signals · ${moves.value.orEmpty().size} removed",
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                }
                timeSensitive(
                    payload.timeSensitive,
                    grants,
                    dismiss,
                    { ids -> act { ids.forEach { client.dismissDigest(listOf(it)) } } },
                ) { openSignal = it }
                newSignals(payload.newSignals) { openSignal = it }
                filed(payload, shown, grants, { openSignal = it }, acknowledge, unfile, read)
                removed(
                    moves.value.orEmpty(),
                    grants,
                    restore,
                    clear,
                    { ids -> act { ids.forEach { client.resolution(it, "restore") } } },
                    { ids -> act { ids.forEach { client.dismissDigest(listOf(it)) } } },
                )
            }

            when (section) {
                DigestSection.Overview -> Unit
                DigestSection.TimeSensitive -> {
                    item(key = "intro") {
                        Text(
                            "Meetings to prepare for, conversations nobody answered, and deadlines near or past, most pressing first.",
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.padding(16.dp),
                        )
                    }
                    timeSensitive(
                        payload.timeSensitive,
                        grants,
                        dismiss,
                        { ids -> act { ids.forEach { client.dismissDigest(listOf(it)) } } },
                    ) { openSignal = it }
                }
                DigestSection.NewSignals -> {
                    item(key = "intro") {
                        Text(
                            "Signals that arrived for goals in Later. Open one, or open its goal from the Queue.",
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.padding(16.dp),
                        )
                    }
                    newSignals(payload.newSignals) { openSignal = it }
                }
                DigestSection.Filed -> {
                    item(key = "intro") {
                        Text(
                            "Adverts, news and newsletters that needed nothing. \"For you\" rows match your interests; a muted row matched a muted topic.",
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.padding(16.dp),
                        )
                    }
                    filed(payload, shown, grants, { openSignal = it }, acknowledge, unfile, read)
                }
                DigestSection.Removed -> {
                    item(key = "intro") {
                        Text(
                            "Items mind moved out of the way in the last day. Restore brings one back while the provider still has it; Clear only removes the entry.",
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.padding(16.dp),
                        )
                    }
                    removed(
                        moves.value.orEmpty(),
                        grants,
                        restore,
                        clear,
                        { ids -> act { ids.forEach { client.resolution(it, "restore") } } },
                        { ids -> act { ids.forEach { client.dismissDigest(listOf(it)) } } },
                    )
                }
            }
        }
    }

    if (showRanges) {
        PickerDialog(
            title = "Range",
            options = DIGEST_RANGES,
            onPick = { range = it; showRanges = false },
            onDismiss = { showRanges = false },
        )
    }
}

private fun LazyListScope.timeSensitive(
    items: List<TimeSensitiveRow>,
    grants: Grants,
    onDismiss: (String) -> Unit,
    onDismissAll: (List<String>) -> Unit,
    onOpen: (String) -> Unit,
) {
    item(key = "ts-title") {
        Column(modifier = Modifier.fillMaxWidth()) {
            SectionTitle("Time-sensitive (${items.size})")
            if (items.isNotEmpty()) {
                TextButton(
                    enabled = grants.canCapture,
                    onClick = { onDismissAll(items.map { it.id }) },
                ) { Text("Dismiss all") }
            }
        }
    }
    if (items.isEmpty()) {
        item(key = "ts-empty") { EmptyText("Nothing time-sensitive.") }
        return
    }
    this.items(items, key = { "ts:${it.id}" }) { row ->
        MindCard(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
            Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(row.title.ifBlank { row.kind }, style = MaterialTheme.typography.titleSmall)
                if (row.spoken.isNotBlank() && row.spoken != row.title) {
                    Text(row.spoken, style = MaterialTheme.typography.bodySmall)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(row.kind, style = MaterialTheme.typography.labelSmall)
                    row.at?.let { Text(ago(it), style = MaterialTheme.typography.labelSmall) }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (grants.canCapture) {
                        TextButton(onClick = { onDismiss(row.id) }) { Text("Dismiss") }
                    }
                }
            }
        }
    }
}

private fun LazyListScope.newSignals(items: List<GoalSignalRow>, onOpen: (String) -> Unit) {
    item(key = "ns-title") { SectionTitle("New signals (${items.size})") }
    if (items.isEmpty()) {
        item(key = "ns-empty") { EmptyText("No new signals for Later goals.") }
        return
    }
    this.items(items, key = { "ns:${it.id}" }) { row ->
        MindCard(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
            Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(row.sender, style = MaterialTheme.typography.titleSmall)
                row.subject?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
                row.summary?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                Text("Goal: ${row.goalTitle}", style = MaterialTheme.typography.labelSmall)
                Text(ago(row.receivedAt), style = MaterialTheme.typography.labelSmall)
                TextButton(onClick = { onOpen(row.id) }) { Text("Open signal") }
            }
        }
    }
}

private fun LazyListScope.filed(
    digest: DigestPayload,
    display: DisplaySettings,
    grants: Grants,
    onOpen: (String) -> Unit,
    onAcknowledge: (String) -> Unit,
    onUnfile: (String) -> Unit,
    onRead: (String) -> Unit,
) {
    val all = digest.forYou + digest.news + digest.adverts
    item(key = "filed-title") { SectionTitle("Filed (${all.size})") }
    if (all.isEmpty()) {
        item(key = "filed-empty") { EmptyText("Nothing was filed.") }
        return
    }
    this.items(all, key = { "filed:${it.id}" }) { row ->
        MindCard(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
            Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        row.sender,
                        style = MaterialTheme.typography.titleSmall,
                        modifier = Modifier.weight(1f),
                    )
                    Text(row.category, style = MaterialTheme.typography.labelSmall)
                }
                if (display.showSubject) {
                    row.subject?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
                }
                row.summary?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                val meta = buildList {
                    if (row.matched.isNotEmpty()) add("matches: ${row.matched.joinToString(", ")}")
                    if (row.muted) add("muted")
                }
                if (meta.isNotEmpty()) {
                    Text(meta.joinToString(" · "), style = MaterialTheme.typography.labelSmall)
                }
                Text(ago(row.receivedAt), style = MaterialTheme.typography.labelSmall)
                Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    TextButton(onClick = { onOpen(row.id) }) { Text("View") }
                    if (grants.canCapture) {
                        TextButton(onClick = { onAcknowledge(row.id) }) { Text("Acknowledge") }
                    }
                }
                // Two rows: the editor's labels ("Move to Map") are kept, and four
                // of them do not fit one phone-width row without breaking a label.
                if (grants.canCapture) {
                    Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                        TextButton(onClick = { onRead(row.id) }) { Text("Mark read") }
                        TextButton(onClick = { onUnfile(row.id) }) { Text("Move to Map") }
                    }
                }
            }
        }
    }
}

private fun LazyListScope.removed(
    items: List<ResolutionRow>,
    grants: Grants,
    onRestore: (String) -> Unit,
    onClear: (String) -> Unit,
    onRestoreAll: (List<String>) -> Unit,
    onClearAll: (List<String>) -> Unit,
) {
    item(key = "removed-title") {
        Column(modifier = Modifier.fillMaxWidth()) {
            SectionTitle("Removed (${items.size})")
            if (items.isNotEmpty()) {
                Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    val restorable = items.filter { it.status == "trashed" }.map { it.id }
                    TextButton(
                        enabled = grants.canChangeSettings && restorable.isNotEmpty(),
                        onClick = { onRestoreAll(restorable) },
                    ) { Text("Restore all") }
                    TextButton(
                        enabled = grants.canCapture,
                        onClick = { onClearAll(items.map { it.id }) },
                    ) { Text("Dismiss all") }
                }
            }
        }
    }
    if (items.isEmpty()) {
        item(key = "removed-empty") { EmptyText("Nothing was moved out of the way.") }
        return
    }
    this.items(items, key = { "removed:${it.id}" }) { row ->
        MindCard(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
            Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(row.sender, style = MaterialTheme.typography.titleSmall)
                Text(row.subject ?: "(no subject)", style = MaterialTheme.typography.bodyMedium)
                row.rule?.let { Text(it, style = MaterialTheme.typography.labelSmall) }
                Text(
                    row.movedAt?.let { "Moved ${ago(it)}" } ?: "Waiting for a decision",
                    style = MaterialTheme.typography.labelSmall,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    if (grants.canChangeSettings && row.status == "trashed") {
                        TextButton(onClick = { onRestore(row.id) }) { Text("Restore") }
                    }
                    if (grants.canCapture) {
                        TextButton(onClick = { onClear(row.id) }) { Text("Clear") }
                    }
                }
                if (row.status == "trash_pending") {
                    Text(
                        "Moving mail to Trash is offered in the editor only.",
                        style = MaterialTheme.typography.labelSmall,
                    )
                }
            }
        }
    }
}