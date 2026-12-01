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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import java.time.LocalTime

/**
 * Settings — the operator's configuration, read-only where a paired device has
 * no permission to write and editable where it does: the quiet period and the
 * display preferences need `settings`.
 *
 * Sending state is always read-only here. Pause/resume and the switches that
 * let mind send or touch the mailbox are refused to devices by the server, and
 * the screen says so instead of offering a control that would fail.
 */
@Composable
fun SettingsScreen(
    client: MindClient,
    session: Session,
    onRejected: (MindException) -> Unit,
    onBack: () -> Unit,
) {
    val grants = session.grants
    val scope = rememberCoroutineScope()
    var notice by remember { mutableStateOf<String?>(null) }
    var quietField by remember { mutableStateOf<String?>(null) }

    val status = remoteState(onRejected) { client.status() }
    val sending = remoteState(onRejected) { client.sending() }
    val ai = remoteState(onRejected) { client.aiConfig() }
    val display = remoteState(onRejected) { client.display() }
    val quiet = remoteState(onRejected) { client.notifications() }
    val focus = remoteState(onRejected) { client.focusSettings() }
    val triage = remoteState(onRejected) { client.triageSettings() }
    val prefs = remoteState(onRejected) { client.digestPrefs() }

    fun saveDisplay(next: DisplaySettings) =
        scope.write(
            onRejected,
            { notice = it },
            { display.update(next) },
        ) { client.saveDisplay(next) }

    fun saveQuiet(next: QuietConfig) =
        scope.write(
            onRejected,
            { notice = it },
            { quiet.update(next) },
        ) { client.saveNotifications(next) }

    AreaScaffold(
        title = Area.Settings.label,
        onBack = onBack,
        refreshing = status.busy || sending.busy || ai.busy || display.busy ||
            quiet.busy || focus.busy || triage.busy || prefs.busy,
        onRefresh = {
            status.refresh(); sending.refresh(); ai.refresh(); display.refresh()
            quiet.refresh(); focus.refresh(); triage.refresh(); prefs.refresh()
        },
    ) {
        LazyColumn(modifier = Modifier.fillMaxSize()) {
            item(key = "notices") {
                Column(modifier = Modifier.fillMaxWidth()) {
                    Notice(grants.notice(Grants.SETTINGS, "editing the quiet period and display preferences is hidden"))
                    ErrorNotice(status.error)
                    ErrorNotice(sending.error)
                    ErrorNotice(ai.error)
                    ErrorNotice(display.error)
                    ErrorNotice(quiet.error)
                    Notice(notice)
                }
            }

            item(key = "status-title") { SectionTitle("Server") }
            val s = status.value
            if (s == null) {
                item(key = "status-none") {
                    EmptyText(
                        if (status.busy) "Loading…"
                        else "The server has not written its status yet.",
                    )
                }
            } else {
                item(key = "status") {
                    Column(modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
                        KeyValue("Version", s.version ?: "—")
                        KeyValue("Started", s.startedAt?.let { stamp(it) } ?: "—")
                        KeyValue("Paused", if (s.paused) "Yes — nothing is sent" else "No")
                        KeyValue("Automatic sends", if (s.sendEnabled) "On" else "Off")
                        KeyValue("Signals today", s.signalsToday.toString())
                        KeyValue("Open thoughts", s.thoughtsOpen.toString())
                        KeyValue("Last signal", s.lastSignalAt?.let { ago(it) } ?: "—")
                    }
                }
                items(s.adapters, key = { "adapter:${it.id}" }) { adapter ->
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 2.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            listOfNotNull(adapter.id, adapter.account).joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall,
                        )
                        Text(
                            if (adapter.canSend) "can send" else "read only",
                            style = MaterialTheme.typography.labelSmall,
                        )
                    }
                }
            }

            item(key = "sending-title") { SectionTitle("Sending") }
            val sd = sending.value
            if (sd != null) {
                item(key = "sending") {
                    Column(modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
                        KeyValue(
                            "Directions may send",
                            "${onOff(sd.send.enabled)}${if (sd.send.locked) ", set by the server" else ""}",
                        )
                        KeyValue(
                            "Move mail to Trash",
                            "${onOff(sd.mailboxWrite.enabled)}${if (sd.mailboxWrite.locked) ", set by the server" else ""}",
                        )
                        KeyValue(
                            "Acknowledge moves mail to Trash",
                            "${onOff(sd.acknowledgeTrash.enabled)}${if (sd.acknowledgeTrash.locked) ", set by the server" else ""}",
                        )
                        Text(
                            "Pause, resume and these switches are changed in the editor only.",
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                        )
                    }
                }
            }

            item(key = "ai-title") { SectionTitle("AI provider") }
            val a = ai.value
            if (a != null) {
                item(key = "ai") {
                    Column(modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
                        KeyValue("Provider", a.provider ?: "—")
                        KeyValue("Classify model", a.classifyModel ?: "—")
                        KeyValue("Draft model", a.draftModel ?: "—")
                        KeyValue("Endpoint", a.baseURL ?: "—")
                        KeyValue("API key", if (a.apiKeyConfigured) "Configured (never shown)" else "Not set")
                        KeyValue("Context tokens", a.contextTokens?.toString() ?: "—")
                    }
                }
            }

            item(key = "quiet-title") { SectionTitle("Notifications") }
            val q = quiet.value
            if (q != null) {
                item(key = "quiet") {
                    Column(modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
                        KeyValue("Quiet period", if (q.enabled) q.window else "Off")
                        if (q.days.isNotEmpty()) {
                            KeyValue("Days", q.days.joinToString(", "))
                        }
                        q.allowedNow?.let { KeyValue("Allowed now", if (it) "Yes" else "No") }
                        if (grants.canChangeSettings) {
                            Row(horizontalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.padding(horizontal = 12.dp)) {
                                TextButton(onClick = { saveQuiet(q.copy(enabled = !q.enabled)) }) {
                                    Text(if (q.enabled) "Turn off" else "Turn on")
                                }
                                TextButton(onClick = { quietField = "start" }) { Text("Start") }
                                TextButton(onClick = { quietField = "end" }) { Text("End") }
                                TextButton(onClick = { quietField = "days" }) { Text("Days") }
                            }
                        }
                    }
                }
            }

            item(key = "display-title") { SectionTitle("Signal fields") }
            val d = display.value
            if (d != null) {
                item(key = "display") {
                    Column(modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
                        DisplayRow("Subject", d.showSubject, grants.canChangeSettings) {
                            saveDisplay(d.copy(showSubject = !d.showSubject))
                        }
                        DisplayRow("Cc", d.showCc, grants.canChangeSettings) {
                            saveDisplay(d.copy(showCc = !d.showCc))
                        }
                        DisplayRow("Bcc", d.showBcc, grants.canChangeSettings) {
                            saveDisplay(d.copy(showBcc = !d.showBcc))
                        }
                        DisplayRow("Prefer HTML body", d.preferHtmlBody, grants.canChangeSettings) {
                            saveDisplay(d.copy(preferHtmlBody = !d.preferHtmlBody))
                        }
                    }
                }
            }

            item(key = "focus-title") { SectionTitle("Focus") }
            focus.value?.let { f ->
                item(key = "focus") {
                    Column(modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
                        KeyValue("Goals in focus at most", f.limit.toString())
                        KeyValue("Ask \"still want this?\" after", "${f.staleDays} days")
                        KeyValue("Bring a goal back before its deadline", "${f.deadlineDays} days")
                    }
                }
            }

            item(key = "triage-title") { SectionTitle("Adverts, news and newsletters") }
            triage.value?.let { t ->
                prefs.value?.let { p ->
                    item(key = "triage") {
                        Column(modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
                            KeyValue("File them to the Digest", onOff(t.filingEnabled))
                            KeyValue("Least confidence to file", t.filingConfidence.toString())
                            KeyValue("Interests", p.interests.joinToString(", ").ifBlank { "—" })
                            KeyValue("Mute", p.mute.joinToString(", ").ifBlank { "—" })
                        }
                    }
                }
            }
        }
    }

    val field = quietField
    val current = quiet.value
    if (field != null && current != null) {
        TextPromptDialog(
            title = when (field) {
                "start" -> "Quiet period starts"
                "end" -> "Quiet period ends"
                else -> "Quiet period days"
            },
            label = if (field == "days") "Days, 0 = Sunday … 6 = Saturday" else "Time, HH:MM",
            initial = when (field) {
                "start" -> "%02d:%02d".format(current.startHour, current.startMinute)
                "end" -> "%02d:%02d".format(current.endHour, current.endMinute)
                else -> current.days.joinToString(",")
            },
            onSave = { text ->
                quietField = null
                if (field == "days") {
                    val days = text.split(",").mapNotNull { it.trim().toIntOrNull() }
                    if (days.isEmpty() || days.any { it !in 0..6 }) {
                        notice = "Days are the numbers 0 to 6, separated by commas."
                    } else {
                        saveQuiet(current.copy(days = days.distinct().sorted()))
                    }
                } else {
                    val time = runCatching { LocalTime.parse(text.trim()) }.getOrNull()
                    if (time == null) {
                        notice = "That is not a time. Use HH:MM."
                    } else if (field == "start") {
                        saveQuiet(current.copy(startHour = time.hour, startMinute = time.minute))
                    } else {
                        saveQuiet(current.copy(endHour = time.hour, endMinute = time.minute))
                    }
                }
            },
            onDismiss = { quietField = null },
        )
    }
}

@Composable
private fun DisplayRow(label: String, on: Boolean, editable: Boolean, onToggle: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 2.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(label, style = MaterialTheme.typography.bodyMedium)
        TextButton(onClick = onToggle, enabled = editable) { Text(onOff(on)) }
    }
}

private fun onOff(value: Boolean): String = if (value) "On" else "Off"

/**
 * Devices — this phone only. Listing, re-scoping and revoking other devices is
 * master-token work, so there is no "Add device" here. Unpairing forgets the
 * token and the cached queue on this phone; the server keeps accepting the
 * token until it is revoked in the editor, and the screen says so.
 */
@Composable
fun DevicesScreen(
    session: Session,
    onUnpaired: () -> Unit,
    onBack: () -> Unit,
) {
    var confirm by remember { mutableStateOf(false) }

    AreaScaffold(
        title = Area.Devices.label,
        onBack = onBack,
        refreshing = false,
        onRefresh = { },
    ) {
        LazyColumn(modifier = Modifier.fillMaxSize()) {
            item(key = "facts") {
                Column(modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) {
                    KeyValue("Name", session.deviceName.ifBlank { "Paired phone" })
                    KeyValue("Server", session.baseUrl)
                    KeyValue(
                        "Permissions",
                        session.scopes.sorted().joinToString(", ").ifBlank { "none" },
                    )
                }
            }
            item(key = "explain") {
                Text(
                    "Listing, re-scoping and revoking devices stays in the editor: a lost phone " +
                        "must not be able to revoke the editor. In VS Code → mind → Devices, " +
                        "revoke \"${session.deviceName.ifBlank { "this phone" }}\" to lock this token out " +
                        "on its next request.",
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.padding(16.dp),
                )
            }
            item(key = "unpair") {
                Column(modifier = Modifier.padding(16.dp)) {
                    TextButton(onClick = { confirm = true }) { Text("Unpair this phone") }
                }
            }
        }
    }

    if (confirm) {
        ConfirmDialog(
            title = "Unpair this phone?",
            text = "This forgets the token and the cached queue on the phone. Revoke the device in " +
                "VS Code → mind → Devices so the server stops accepting the token.",
            confirmLabel = "Unpair",
            onConfirm = {
                confirm = false
                onUnpaired()
            },
            onDismiss = { confirm = false },
        )
    }
}