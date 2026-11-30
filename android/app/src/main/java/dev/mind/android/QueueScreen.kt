package dev.mind.android

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import java.text.DateFormat
import java.util.Date
import kotlinx.coroutines.launch

/**
 * The Queue: drafts to approve and signals to acknowledge.
 *
 * Everything the token cannot do is absent rather than present and failing, with
 * one line at the top saying which permission is missing and where to grant it.
 * A refused request is shown in the server's own words; a 401 leaves for pairing.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun QueueScreen(
    client: MindClient,
    store: TokenStore,
    session: Session,
    onRejected: (MindException) -> Unit,
    onBack: () -> Unit,
) {
    val grants = session.grants
    var queue by remember { mutableStateOf<List<QueueItem>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    var staleAt by remember { mutableStateOf<Long?>(null) }
    var busy by remember { mutableStateOf(false) }
    var showCapture by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    fun fail(e: Exception) {
        val refusal = e as? MindException
        if (refusal != null && refusal.unauthorized) {
            onRejected(refusal)
        } else {
            error = e.message ?: "The request failed."
        }
    }

    fun load() {
        scope.launch {
            busy = true
            try {
                val snapshot = client.queue()
                store.cacheQueue(snapshot.raw)
                queue = snapshot.items
                staleAt = null
                error = null
            } catch (e: Exception) {
                if (e is MindException && e.unauthorized) {
                    onRejected(e)
                    return@launch
                }
                val cached = store.cachedQueue()
                if (cached != null) {
                    queue = MindClient.parseQueue(cached.first)
                    staleAt = cached.second
                }
                error = e.message ?: "Could not reach the server"
            } finally {
                busy = false
            }
        }
    }

    LaunchedEffect(Unit) { load() }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(Area.Queue.label) },
                navigationIcon = { TextButton(onClick = onBack) { Text("Areas") } },
                actions = {
                    TextButton(onClick = { load() }, enabled = !busy) {
                        Text(if (busy) "…" else "Refresh")
                    }
                    if (grants.canCapture) {
                        TextButton(onClick = { showCapture = true }) { Text("Capture") }
                    }
                },
            )
        },
    ) { padding ->
        Column(modifier = Modifier.fillMaxSize().padding(padding)) {
            ScopeNotice(grants.notice(Grants.CAPTURE, "Capture and Acknowledge are hidden"))
            ScopeNotice(grants.notice(Grants.SEND, "Approve and Discard are hidden"))

            val stale = staleAt
            if (stale != null) {
                Text(
                    "Offline — showing the queue cached " +
                        DateFormat.getDateTimeInstance().format(Date(stale)),
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                )
            } else {
                error?.let {
                    Text(
                        it,
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                    )
                }
            }

            if (queue.isEmpty()) {
                Text(
                    if (busy) "Loading…" else "Nothing is waiting.",
                    modifier = Modifier.padding(16.dp),
                )
            } else {
                LazyColumn(modifier = Modifier.fillMaxSize()) {
                    items(queue, key = { it.id }) { item ->
                        QueueCard(
                            item = item,
                            canCapture = grants.canCapture,
                            canSend = grants.canSend,
                            onDone = { load() },
                            onAcknowledge = {
                                scope.launch {
                                    try {
                                        client.acknowledge(item.signalId)
                                        load()
                                    } catch (e: Exception) {
                                        fail(e)
                                    }
                                }
                            },
                            onApprove = {
                                item.actionId?.let { actionId ->
                                    scope.launch {
                                        try {
                                            client.approve(actionId, item.draftHash)
                                            load()
                                        } catch (e: Exception) {
                                            fail(e)
                                        }
                                    }
                                }
                            },
                            onDiscard = {
                                item.actionId?.let { actionId ->
                                    scope.launch {
                                        try {
                                            client.discard(actionId)
                                            load()
                                        } catch (e: Exception) {
                                            fail(e)
                                        }
                                    }
                                }
                            },
                        )
                        HorizontalDivider()
                    }
                }
            }
        }
    }

    if (showCapture) {
        CaptureDialog(
            onDismiss = { showCapture = false },
            onSave = { title, body ->
                showCapture = false
                scope.launch {
                    try {
                        client.capture(title, body)
                        load()
                    } catch (e: Exception) {
                        fail(e)
                    }
                }
            },
        )
    }
}

/** The one-line explanation for a control the token cannot use. */
@Composable
private fun ScopeNotice(text: String?) {
    if (text == null) return
    Text(
        text,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
    )
}

@Composable
private fun QueueCard(
    item: QueueItem,
    canCapture: Boolean,
    canSend: Boolean,
    onDone: () -> Unit,
    onAcknowledge: () -> Unit,
    onApprove: () -> Unit,
    onDiscard: () -> Unit,
) {
    Card(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(item.sender.ifBlank { "mind" }, style = MaterialTheme.typography.titleSmall)
            Text(item.summary, style = MaterialTheme.typography.bodyMedium)
            item.draftPreview?.let {
                Text("Draft: $it", style = MaterialTheme.typography.bodySmall)
            }
            if (item.bucket.isNotBlank()) {
                Text(item.bucket, style = MaterialTheme.typography.labelSmall)
            }

            val actionId = item.actionId
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (canSend && item.type == "reply" && actionId != null) {
                    TextButton(onClick = onApprove) { Text("Approve") }
                    TextButton(onClick = onDiscard) { Text("Discard") }
                }
                if (canCapture && item.type == "attention") {
                    TextButton(onClick = onAcknowledge) { Text("Acknowledge") }
                }
                TextButton(onClick = onDone) { Text("Reload") }
            }
        }
    }
}

@Composable
private fun CaptureDialog(onDismiss: () -> Unit, onSave: (String, String) -> Unit) {
    var title by remember { mutableStateOf("") }
    var body by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Capture a thought") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text("Title") },
                    singleLine = true,
                )
                OutlinedTextField(
                    value = body,
                    onValueChange = { body = it },
                    label = { Text("Body (optional)") },
                )
            }
        },
        confirmButton = {
            TextButton(
                enabled = title.isNotBlank(),
                onClick = { onSave(title.trim(), body) },
            ) { Text("Capture") }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        },
    )
}