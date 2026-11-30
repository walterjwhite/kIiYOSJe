package dev.mind.android

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import kotlinx.coroutines.launch
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import org.json.JSONObject

private val EVENT_RANGES = listOf(
    "1h" to "Last hour",
    "4h" to "Last 4 hours",
    "12h" to "Last 12 hours",
    "today" to "Today",
    "7d" to "7 days",
    "30d" to "30 days",
    "all" to "All",
)

/**
 * Activity — the weekly activity files, newest week first. The server lists
 * them; the files themselves are edited in the editor.
 */
@Composable
fun ActivityScreen(
    client: MindClient,
    session: Session,
    onRejected: (MindException) -> Unit,
    onBack: () -> Unit,
) {
    val activity = remoteState(onRejected) { client.activity() }

    AreaScaffold(
        title = Area.Activity.label,
        onBack = onBack,
        refreshing = activity.busy,
        onRefresh = { activity.refresh() },
    ) {
        LazyColumn(modifier = Modifier.fillMaxSize()) {
            item(key = "notices") {
                Column(modifier = Modifier.fillMaxWidth()) {
                    ErrorNotice(activity.error)
                    activity.value?.let { KeyValue("Folder", it.dir) }
                }
            }
            val entries = activity.value?.entries.orEmpty()
            if (entries.isEmpty()) {
                item(key = "empty") {
                    EmptyText(if (activity.busy) "Loading…" else "No activity files yet.")
                }
            }
            items(entries, key = { it.path }) { entry ->
                Card(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                    Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(entry.week, style = MaterialTheme.typography.titleSmall)
                        Text(entry.path, style = MaterialTheme.typography.labelSmall)
                        Text(
                            entry.modifiedAt?.let { "Saved ${stamp(it)}" } ?: "Modified time unavailable",
                            style = MaterialTheme.typography.labelSmall,
                        )
                    }
                }
            }
        }
    }
}

/**
 * Journal — the operator's own dated notes. System activity lives in System
 * Events, so this is only what was written by hand. Adding one needs `capture`.
 */
@Composable
fun JournalScreen(
    client: MindClient,
    session: Session,
    onRejected: (MindException) -> Unit,
    onBack: () -> Unit,
) {
    val grants = session.grants
    val scope = rememberCoroutineScope()
    var notice by remember { mutableStateOf<String?>(null) }
    var showAdd by remember { mutableStateOf(false) }
    val notes = remoteState(onRejected) { client.events(kind = "journal.note", limit = 200) }

    AreaScaffold(
        title = Area.Journal.label,
        onBack = onBack,
        refreshing = notes.busy,
        onRefresh = { notes.refresh() },
        actions = {
            TextButton(onClick = { showAdd = true }, enabled = grants.canCapture) { Text("Add note") }
        },
    ) {
        LazyColumn(modifier = Modifier.fillMaxSize()) {
            item(key = "notices") {
                Column(modifier = Modifier.fillMaxWidth()) {
                    Notice(grants.notice(Grants.CAPTURE, "adding a note is hidden"))
                    ErrorNotice(notes.error)
                    Notice(notice)
                }
            }
            val rows = notes.value.orEmpty()
            item(key = "count") { SectionTitle("Notes (${rows.size})") }
            if (rows.isEmpty()) {
                item(key = "empty") {
                    EmptyText(if (notes.busy) "Loading…" else "No notes yet — write one above.")
                }
            }
            items(rows, key = { it.id }) { note ->
                Card(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                    Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(stamp(note.at), style = MaterialTheme.typography.labelSmall)
                        Text(note.noteText, style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
        }
    }

    if (showAdd) {
        TextPromptDialog(
            title = "Add a note",
            label = "What's worth remembering?",
            multiline = true,
            onSave = { text ->
                showAdd = false
                scope.write(onRejected, { notice = it }, { notes.refresh() }) { client.addNote(text) }
            },
            onDismiss = { showAdd = false },
        )
    }
}

/**
 * System Events — everything the server recorded, except journal notes (which
 * have their own screen) and model calls (which belong to Model Trace). The
 * payload is shown as the server wrote it; none of these rows carries message
 * text or a prompt.
 */
@Composable
fun SystemEventsScreen(
    client: MindClient,
    session: Session,
    onRejected: (MindException) -> Unit,
    onBack: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var range by rememberSaveable { mutableStateOf("today") }
    var rows by remember { mutableStateOf<List<EventRow>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var showRanges by remember { mutableStateOf(false) }

    fun load() {
        scope.launch {
            busy = true
            try {
                rows = client.events(range = range, exclude = "ai.call.", limit = 500)
                    .filter { it.kind != "journal.note" }
                error = null
            } catch (failure: Exception) {
                val refusal = failure as? MindException
                if (refusal != null && refusal.unauthorized) {
                    onRejected(refusal)
                    return@launch
                }
                error = failure.message ?: "Could not read the event log."
            } finally {
                busy = false
            }
        }
    }

    LaunchedEffect(range) { load() }

    AreaScaffold(
        title = Area.SystemEvents.label,
        onBack = onBack,
        refreshing = busy,
        onRefresh = { load() },
        actions = { TextButton(onClick = { showRanges = true }) { Text(eventRangeLabel(range)) } },
    ) {
        LazyColumn(modifier = Modifier.fillMaxSize()) {
            item(key = "notices") {
                Column(modifier = Modifier.fillMaxWidth()) { ErrorNotice(error) }
            }
            item(key = "count") { SectionTitle("${rows.size} events") }
            if (rows.isEmpty()) {
                item(key = "empty") { EmptyText(if (busy) "Loading…" else "Nothing in this range.") }
            }
            items(rows, key = { it.id }) { event ->
                Card(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 3.dp)) {
                    Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text("${stamp(event.at)} · ${event.kind}", style = MaterialTheme.typography.labelMedium)
                        Text(event.actor, style = MaterialTheme.typography.labelSmall)
                        prettyJson(event.payload)?.let {
                            Text(it.take(600), style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
        }
    }

    if (showRanges) {
        PickerDialog(
            title = "Range",
            options = EVENT_RANGES,
            onPick = { range = it; showRanges = false },
            onDismiss = { showRanges = false },
        )
    }
}

/**
 * Model Trace — the per-step processing detail for recent signals, from the
 * `signal.processed` events: each model call's operation, provider, model,
 * duration, result and character/token counts, plus the steps that were
 * skipped and why.
 *
 * It never shows a prompt or a message: the event records sizes, not text.
 * A signal is expanded to its own steps; the newest are first.
 */
@Composable
fun ModelTraceScreen(
    client: MindClient,
    session: Session,
    onRejected: (MindException) -> Unit,
    onBack: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var range by rememberSaveable { mutableStateOf("today") }
    var traces by remember { mutableStateOf<List<TraceSignal>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var showRanges by remember { mutableStateOf(false) }

    fun load() {
        scope.launch {
            busy = true
            try {
                traces = Payloads.trace(client.events(kind = "signal.processed", range = range, limit = 500))
                error = null
            } catch (failure: Exception) {
                val refusal = failure as? MindException
                if (refusal != null && refusal.unauthorized) {
                    onRejected(refusal)
                    return@launch
                }
                error = failure.message ?: "Could not read the trace."
            } finally {
                busy = false
            }
        }
    }

    LaunchedEffect(range) { load() }

    AreaScaffold(
        title = Area.ModelTrace.label,
        onBack = onBack,
        refreshing = busy,
        onRefresh = { load() },
        actions = { TextButton(onClick = { showRanges = true }) { Text(eventRangeLabel(range)) } },
    ) {
        LazyColumn(modifier = Modifier.fillMaxSize()) {
            item(key = "notices") {
                Column(modifier = Modifier.fillMaxWidth()) {
                    ErrorNotice(error)
                    Notice("Only sizes and outcomes are recorded here; no prompt or message text is shown.")
                }
            }
            item(key = "count") { SectionTitle("${traces.size} processed signals") }
            if (traces.isEmpty()) {
                item(key = "empty") { EmptyText(if (busy) "Loading…" else "Nothing in this range.") }
            }
            items(traces, key = { "${it.at}:${it.signalId}" }) { trace ->
                Card(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                    Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(
                            "${trace.adapter} · ${trace.disposition}",
                            style = MaterialTheme.typography.titleSmall,
                        )
                        Text(
                            listOfNotNull(
                                trace.signalId?.take(12),
                                trace.directionId,
                                stamp(trace.at),
                            ).joinToString(" · "),
                            style = MaterialTheme.typography.labelSmall,
                        )
                        if (trace.calls.isEmpty()) {
                            Text("No model call.", style = MaterialTheme.typography.bodySmall)
                        }
                        for (call in trace.calls) {
                            Text(
                                "${call.operation} · ${call.provider}/${call.model} · " +
                                    "${durationLabel(call.durationMs)} · ${if (call.ok) "ok" else "failed"}",
                                style = MaterialTheme.typography.bodySmall,
                            )
                            Text(
                                "${call.promptChars} → ${call.responseChars} chars" +
                                    (call.inputTokens?.let { " · ${it} in" } ?: "") +
                                    (call.outputTokens?.let { " · ${it} out" } ?: "") +
                                    (call.error?.let { " · $it" } ?: ""),
                                style = MaterialTheme.typography.labelSmall,
                            )
                        }
                        for (skipped in trace.skipped) {
                            Text("Skipped: $skipped", style = MaterialTheme.typography.labelSmall)
                        }
                    }
                }
            }
        }
    }

    if (showRanges) {
        PickerDialog(
            title = "Range",
            options = EVENT_RANGES.filter { it.first != "all" },
            onPick = { range = it; showRanges = false },
            onDismiss = { showRanges = false },
        )
    }
}

private fun eventRangeLabel(range: String): String =
    EVENT_RANGES.firstOrNull { it.first == range }?.second ?: range

/** Pretty JSON when the payload is JSON; nothing when it is not, so no raw blob is echoed. */
private fun prettyJson(payload: String): String? =
    runCatching { JSONObject(payload).toString(2) }.getOrNull()