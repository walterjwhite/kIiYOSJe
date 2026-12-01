package dev.mind.android

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.FlowRowScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * A screen's data, loaded once and reloadable.
 *
 * Every screen uses the same three states — the last value, the last refusal,
 * and whether a request is in flight — so an offline phone, a 401 and a 403 all
 * look the same everywhere. A 401 leaves for pairing through [onRejected].
 */
class RemoteState<T>(
    val value: T?,
    val error: String?,
    val busy: Boolean,
    private val reload: () -> Unit,
    val update: (T) -> Unit,
) {
    fun refresh() = reload()
}

@Composable
fun <T> remoteState(
    onRejected: (MindException) -> Unit,
    fetch: suspend () -> T,
): RemoteState<T> {
    var value by remember { mutableStateOf<T?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val rejected by rememberUpdatedState(onRejected)
    val reload: () -> Unit = {
        scope.launch {
            busy = true
            try {
                value = fetch()
                error = null
            } catch (failure: Exception) {
                val refusal = failure as? MindException
                if (refusal != null && refusal.unauthorized) {
                    rejected(refusal)
                } else {
                    error = failure.message ?: "The request failed."
                }
            } finally {
                busy = false
            }
        }
    }
    LaunchedEffect(Unit) { reload() }
    return RemoteState(value, error, busy, reload) { value = it }
}

/** Runs a write, routing a 401 to pairing and anything else to the screen's notice. */
fun CoroutineScope.write(
    onRejected: (MindException) -> Unit,
    onError: (String) -> Unit,
    after: () -> Unit,
    block: suspend () -> Unit,
) {
    launch {
        try {
            block()
            after()
        } catch (failure: Exception) {
            val refusal = failure as? MindException
            if (refusal != null && refusal.unauthorized) {
                onRejected(refusal)
            } else {
                onError(failure.message ?: "The request failed.")
            }
        }
    }
}

/**
 * The frame every area shares: back to the list, a refresh control, and a pull
 * to refresh gesture. [onResume] runs when the app returns to the foreground,
 * which is how the Queue reloads without polling in the background.
 *
 * Screen-specific [actions] sit in their own scrollable row under the bar rather
 * than beside the title: on a phone the bar has room for the title, back and the
 * one refresh control, and a screen with three actions (the Digest Overview)
 * wrapped the title to "Overv / iew" when they shared it.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AreaScaffold(
    title: String,
    onBack: () -> Unit,
    backLabel: String = "Areas",
    refreshing: Boolean,
    onRefresh: () -> Unit,
    onResume: (() -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
    content: @Composable () -> Unit,
) {
    if (onResume != null) {
        LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { onResume() }
    }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = { TextButton(onClick = onBack) { Text(backLabel) } },
                actions = {
                    TextButton(onClick = onRefresh, enabled = !refreshing) {
                        Text(if (refreshing) "…" else "Refresh")
                    }
                },
            )
        },
    ) { padding ->
        Column(modifier = Modifier.fillMaxSize().padding(padding)) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                content = actions,
            )
            PullToRefreshBox(
                isRefreshing = refreshing,
                onRefresh = onRefresh,
                modifier = Modifier.fillMaxSize().weight(1f),
            ) {
                content()
            }
        }
    }
}

/** A one-line explanation; nothing is shown when there is nothing to explain. */
@Composable
fun Notice(text: String?) {
    if (text == null) return
    Text(
        text,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
    )
}

@Composable
fun ErrorNotice(text: String?) {
    if (text == null) return
    Text(
        text,
        color = MaterialTheme.colorScheme.error,
        style = MaterialTheme.typography.bodySmall,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
    )
}

/**
 * A section heading with the extension's rule: a full-width hairline and a
 * short accent segment, so every area reads like the editor's panels.
 */
@Composable
fun SectionTitle(text: String) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 2.dp),
    ) {
        Text(text, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
        Box(modifier = Modifier.fillMaxWidth().padding(top = 4.dp)) {
            HorizontalDivider(
                modifier = Modifier.align(Alignment.BottomStart),
                color = MaterialTheme.colorScheme.outlineVariant,
            )
            Box(
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .width(40.dp)
                    .height(2.dp)
                    .background(MaterialTheme.colorScheme.primary),
            )
        }
    }
}

/**
 * A row of actions that wraps instead of squeezing. A plain Row hands the last
 * buttons whatever width is left, so a screen with six actions drew its final
 * label one letter per line and stretched the card around the empty column.
 * FlowRow moves the overflow to the next line, so every label stays readable.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ActionRow(
    modifier: Modifier = Modifier,
    content: @Composable FlowRowScope.() -> Unit,
) {
    FlowRow(
        modifier = modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
        content = content,
    )
}

/**
 * The extension's panel surface: a flat, bordered box (8 dp corners, one
 * hairline) rather than a raised Material card, which is how every editor
 * panel draws a group of rows.
 */
@Composable
fun MindCard(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier = modifier
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(8.dp))
            .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(8.dp)),
        content = content,
    )
}

@Composable
fun EmptyText(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(16.dp),
    )
}

@Composable
fun KeyValue(label: String, value: String) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 3.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(label, style = MaterialTheme.typography.labelMedium, modifier = Modifier.fillMaxWidth(0.38f))
        Text(value.ifBlank { "—" }, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
fun Divider() = HorizontalDivider(modifier = Modifier.padding(vertical = 4.dp))

/** A choice without a dropdown menu; the options are the server's enumerated values. */
@Composable
fun PickerDialog(
    title: String,
    options: List<Pair<String, String>>,
    onPick: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                options.forEach { (id, label) ->
                    TextButton(onClick = { onPick(id) }, modifier = Modifier.fillMaxWidth()) {
                        Text(label, modifier = Modifier.fillMaxWidth())
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
fun TextPromptDialog(
    title: String,
    label: String,
    initial: String = "",
    multiline: Boolean = false,
    allowEmpty: Boolean = false,
    onSave: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    var text by remember { mutableStateOf(initial) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                label = { Text(label) },
                singleLine = !multiline,
                minLines = if (multiline) 4 else 1,
            )
        },
        confirmButton = {
            TextButton(
                enabled = allowEmpty || text.isNotBlank(),
                onClick = { onSave(text) },
            ) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
fun ConfirmDialog(
    title: String,
    text: String,
    confirmLabel: String = "Confirm",
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(text) },
        confirmButton = { TextButton(onClick = onConfirm) { Text(confirmLabel) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

// ── formatting ────────────────────────────────────────────────────────────────

private val STAMP: DateTimeFormatter = DateTimeFormatter.ofPattern("d MMM yyyy, HH:mm")
private val DAY: DateTimeFormatter = DateTimeFormatter.ofPattern("d MMM yyyy")

private fun instant(iso: String?): Instant? =
    iso?.takeIf { it.isNotBlank() }?.let { runCatching { Instant.parse(it) }.getOrNull() }

fun stamp(iso: String?): String =
    instant(iso)?.atZone(ZoneId.systemDefault())?.format(STAMP) ?: "—"

fun dayLabel(iso: String?): String =
    instant(iso)?.atZone(ZoneId.systemDefault())?.format(DAY) ?: (iso ?: "—")

fun ago(iso: String?): String {
    val then = instant(iso) ?: return "—"
    val seconds = Duration.between(then, Instant.now()).seconds.coerceAtLeast(0)
    return when {
        seconds < 60 -> "just now"
        seconds < 3_600 -> "${seconds / 60} min ago"
        seconds < 86_400 -> "${seconds / 3_600} h ago"
        seconds < 7 * 86_400 -> "${seconds / 86_400} d ago"
        else -> dayLabel(iso)
    }
}

fun durationLabel(ms: Double?): String {
    if (ms == null) return "—"
    return when {
        ms < 1_000 -> "${ms.toInt()} ms"
        ms < 60_000 -> "${(ms / 1_000).toInt()} s"
        else -> "${(ms / 60_000).toInt()} min"
    }
}

/**
 * What the phone shows for a signal body when the operator prefers the HTML one.
 * Compose has no HTML renderer, so tags become whitespace and the handful of
 * entities that appear in mail text are decoded. The plain body remains when
 * there is no HTML body, and the flag never hides the text.
 */
fun htmlToText(html: String?): String? {
    if (html.isNullOrBlank()) return null
    val text = html
        .replace(Regex("(?is)<(script|style)[^>]*>.*?</\\1>"), " ")
        .replace(Regex("(?i)<br\\s*/?>"), "\n")
        .replace(Regex("(?i)</p>"), "\n\n")
        .replace(Regex("<[^>]+>"), " ")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace(Regex("[ \\t]+"), " ")
        .replace(Regex("\\n{3,}"), "\n\n")
        .trim()
    return text.ifEmpty { null }
}

/** The subject row is hidden when the operator turned subjects off in Settings. */
/** Same channel label as the extension: adapter, then the account when it adds information. */
fun channelLabel(adapter: String, account: String?): String {
    if (account.isNullOrBlank()) return adapter
    return if (adapter == account || adapter.endsWith(":$account")) adapter else "$adapter:$account"
}

fun signalSubject(signal: SignalRow, display: DisplaySettings): String? =
    if (display.showSubject) signal.subject else null

/** Cc and Bcc appear only when their display flags are on. */
fun signalRecipients(signal: SignalRow, display: DisplaySettings): List<Pair<String, String>> =
    buildList {
        if (display.showCc && signal.cc.isNotEmpty()) add("Cc" to signal.cc.joinToString(", "))
        if (display.showBcc && signal.bcc.isNotEmpty()) add("Bcc" to signal.bcc.joinToString(", "))
    }