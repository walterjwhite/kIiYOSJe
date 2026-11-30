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
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import org.json.JSONObject

private val POSTURES = listOf("absorb", "draft", "surface", "escalate")
private val AUTONOMIES = listOf("observe", "draft", "send")
private val SCOPE_KINDS = listOf("person", "project", "topic", "thread")

/**
 * Directions — the same table and detail screen the editor has. The enabled
 * switch, the short fields, the enumerated ones and the three prompt fields all
 * save through PUT /directions/:id; the dry run calls POST /directions/preview
 * and writes nothing but a preview event.
 *
 * A Direction created here starts from the minimum the server accepts; the YAML
 * file remains the source of truth, and the screen says which file it is.
 */
@Composable
fun DirectionsScreen(
    client: MindClient,
    session: Session,
    onRejected: (MindException) -> Unit,
    onBack: () -> Unit,
) {
    val grants = session.grants
    val scope = rememberCoroutineScope()
    var notice by remember { mutableStateOf<String?>(null) }
    var selected by rememberSaveable { mutableStateOf<String?>(null) }
    var editing by remember { mutableStateOf<DirectionEdit?>(null) }
    var picker by remember { mutableStateOf<DirectionPicker?>(null) }
    var showDelete by remember { mutableStateOf(false) }
    var showNew by remember { mutableStateOf(false) }
    var preview by remember { mutableStateOf<String?>(null) }

    val directions = remoteState(onRejected) { client.directions() }
    val current = directions.value?.firstOrNull { it.id == selected }

    fun write(block: suspend () -> Unit) =
        scope.write(onRejected, { notice = it }, { directions.refresh() }, block)

    fun save(changes: JSONObject) = write { client.updateDirection(selected.orEmpty(), changes) }

    if (selected != null && current != null) {
        AreaScaffold(
            title = current.name,
            onBack = { selected = null; preview = null },
            backLabel = "Directions",
            refreshing = directions.busy,
            onRefresh = { directions.refresh() },
        ) {
            LazyColumn(modifier = Modifier.fillMaxSize()) {
                item(key = "notices") {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        Notice(grants.notice(Grants.SETTINGS, "editing this Direction is hidden"))
                        ErrorNotice(directions.error)
                        Notice(notice)
                    }
                }

                item(key = "facts") {
                    Column(modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) {
                        KeyValue("Id", current.id)
                        KeyValue("File", current.file)
                        KeyValue("Enabled", if (current.enabled) "On" else "Off")
                        KeyValue("Scope", "${current.scopeKind}: ${current.scopeValue}")
                        KeyValue("Posture", current.posture)
                        KeyValue("Autonomy", current.autonomy)
                        KeyValue("Confidence min", current.confidenceMin.toString())
                        KeyValue(
                            "Signals",
                            "${current.signals} total · ${current.absorbed} absorbed · " +
                                "${current.proposed} proposed · ${current.discarded} discarded" +
                                (current.overrideRate?.let { " (${it.percent()} overridden)" } ?: ""),
                        )
                    }
                }

                item(key = "actions") {
                    Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
                        if (grants.canChangeSettings) {
                            TextButton(onClick = { write { client.updateDirection(current.id, JSONObject().put("enabled", !current.enabled)) } }) {
                                Text(if (current.enabled) "Disable" else "Enable")
                            }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                            if (grants.canChangeSettings) {
                                TextButton(onClick = { editing = DirectionEdit.Name }) { Text("Name") }
                                TextButton(onClick = { picker = DirectionPicker.ScopeKind }) { Text("Scope kind") }
                                TextButton(onClick = { editing = DirectionEdit.ScopeValue }) { Text("Scope value") }
                                TextButton(onClick = { picker = DirectionPicker.Posture }) { Text("Posture") }
                                TextButton(onClick = { picker = DirectionPicker.Autonomy }) { Text("Autonomy") }
                                TextButton(onClick = { editing = DirectionEdit.Confidence }) { Text("Confidence") }
                            }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                            if (grants.canChangeSettings) {
                                TextButton(onClick = { editing = DirectionEdit.Standard }) { Text("Guidance") }
                                TextButton(onClick = { editing = DirectionEdit.MatchPrompt }) { Text("Match prompt") }
                                TextButton(onClick = { editing = DirectionEdit.ResponsePrompt }) { Text("Response prompt") }
                                TextButton(onClick = { editing = DirectionEdit.TransformPrompt }) { Text("Transform prompt") }
                            }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                            TextButton(
                                enabled = grants.canChangeSettings,
                                onClick = {
                                    scope.write(
                                        onRejected,
                                        { notice = it },
                                        { },
                                    ) {
                                        val result = client.previewDirection(current.id)
                                        preview = "Would match ${result.wouldMatch} of ${result.sampled} " +
                                            "stored signals" +
                                            if (result.guardsTriggered > 0) {
                                                ", ${result.guardsTriggered} with a guard triggered"
                                            } else {
                                                ""
                                            } + ". Nothing was written."
                                    }
                                },
                            ) { Text("Preview matches") }
                            TextButton(enabled = grants.canChangeSettings, onClick = { showDelete = true }) {
                                Text("Delete")
                            }
                        }
                        preview?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                    }
                }

                item(key = "guidance-title") { SectionTitle("Guidance") }
                item(key = "guidance") {
                    Text(
                        current.standard.ifBlank { "—" },
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                    )
                }
                item(key = "prompts-title") { SectionTitle("Prompts") }
                item(key = "prompts") {
                    Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
                        Text("Match: ${current.matchPrompt ?: "—"}", style = MaterialTheme.typography.bodySmall)
                        Text("Response: ${current.responsePrompt ?: "—"}", style = MaterialTheme.typography.bodySmall)
                        Text("Transform: ${current.transformPrompt ?: "—"}", style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }
    } else {
        AreaScaffold(
            title = Area.Directions.label,
            onBack = onBack,
            refreshing = directions.busy,
            onRefresh = { directions.refresh() },
            actions = {
                TextButton(onClick = { showNew = true }, enabled = grants.canChangeSettings) {
                    Text("New")
                }
            },
        ) {
            LazyColumn(modifier = Modifier.fillMaxSize()) {
                item(key = "notices") {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        Notice(grants.notice(Grants.SETTINGS, "enable, edit, preview and create are hidden"))
                        ErrorNotice(directions.error)
                        Notice(notice)
                    }
                }
                val rows = directions.value.orEmpty()
                if (rows.isEmpty()) {
                    item(key = "empty") {
                        EmptyText(if (directions.busy) "Loading…" else "No Directions are loaded.")
                    }
                }
                items(rows, key = { it.id }) { row ->
                    Card(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(
                                    row.name,
                                    style = MaterialTheme.typography.titleSmall,
                                    modifier = Modifier.weight(1f),
                                )
                                Text(if (row.enabled) "On" else "Off", style = MaterialTheme.typography.labelSmall)
                            }
                            Text(
                                "${row.posture} · ${row.autonomy} · confidence ${row.confidenceMin}",
                                style = MaterialTheme.typography.bodySmall,
                            )
                            Text(
                                "${row.signals} signals" +
                                    (row.overrideRate?.let { " · ${it.percent()} overridden" } ?: ""),
                                style = MaterialTheme.typography.labelSmall,
                            )
                            Text(row.file, style = MaterialTheme.typography.labelSmall)
                            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                TextButton(onClick = { selected = row.id }) { Text("Open") }
                                if (grants.canChangeSettings) {
                                    TextButton(
                                        onClick = {
                                            write {
                                                client.updateDirection(
                                                    row.id,
                                                    JSONObject().put("enabled", !row.enabled),
                                                )
                                            }
                                        },
                                    ) { Text(if (row.enabled) "Disable" else "Enable") }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    val edit = editing
    if (edit != null) {
        val initial = when (edit) {
            DirectionEdit.Name -> current?.name.orEmpty()
            DirectionEdit.ScopeValue -> current?.scopeValue.orEmpty()
            DirectionEdit.Confidence -> current?.confidenceMin?.toString().orEmpty()
            DirectionEdit.Standard -> current?.standard.orEmpty()
            DirectionEdit.MatchPrompt -> current?.matchPrompt.orEmpty()
            DirectionEdit.ResponsePrompt -> current?.responsePrompt.orEmpty()
            DirectionEdit.TransformPrompt -> current?.transformPrompt.orEmpty()
        }
        val multiline = edit in setOf(
            DirectionEdit.Standard,
            DirectionEdit.MatchPrompt,
            DirectionEdit.ResponsePrompt,
            DirectionEdit.TransformPrompt,
        )
        TextPromptDialog(
            title = edit.title,
            label = edit.field,
            initial = initial,
            multiline = multiline,
            allowEmpty = edit != DirectionEdit.Name &&
                edit != DirectionEdit.ScopeValue && edit != DirectionEdit.Confidence,
            onSave = { value ->
                editing = null
                if (edit == DirectionEdit.Confidence) {
                    val number = value.toDoubleOrNull()
                    if (number == null || number !in 0.0..1.0) {
                        notice = "Confidence must be a number between 0 and 1."
                    } else {
                        save(JSONObject().put(edit.field, number))
                    }
                } else {
                    save(JSONObject().put(edit.field, value))
                }
            },
            onDismiss = { editing = null },
        )
    }

    val choosing = picker
    if (choosing != null) {
        val options = when (choosing) {
            DirectionPicker.ScopeKind -> SCOPE_KINDS
            DirectionPicker.Posture -> POSTURES
            DirectionPicker.Autonomy -> AUTONOMIES
        }
        PickerDialog(
            title = choosing.title,
            options = options.map { it to it },
            onPick = { value ->
                picker = null
                save(JSONObject().put(choosing.field, value))
            },
            onDismiss = { picker = null },
        )
    }

    if (showDelete) {
        ConfirmDialog(
            title = "Delete \"${current?.name ?: "Direction"}\"?",
            text = "Its YAML file is renamed to .yaml.deleted so it can be restored.",
            confirmLabel = "Delete",
            onConfirm = {
                showDelete = false
                val id = selected
                if (id != null) {
                    selected = null
                    write { client.deleteDirection(id) }
                }
            },
            onDismiss = { showDelete = false },
        )
    }

    if (showNew) {
        NewDirectionDialog(
            onCreate = { id, config ->
                showNew = false
                write { client.createDirection(id, config) }
            },
            onDismiss = { showNew = false },
        )
    }
}

private sealed interface DirectionEdit {
    val title: String
    val field: String

    data object Name : DirectionEdit {
        override val title = "Name"
        override val field = "name"
    }

    data object ScopeValue : DirectionEdit {
        override val title = "Scope value"
        override val field = "scopeValue"
    }

    data object Confidence : DirectionEdit {
        override val title = "Minimum confidence"
        override val field = "confidenceMin"
    }

    data object Standard : DirectionEdit {
        override val title = "Guidance"
        override val field = "standard"
    }

    data object MatchPrompt : DirectionEdit {
        override val title = "Match prompt"
        override val field = "matchPrompt"
    }

    data object ResponsePrompt : DirectionEdit {
        override val title = "Response prompt"
        override val field = "responsePrompt"
    }

    data object TransformPrompt : DirectionEdit {
        override val title = "Transform prompt"
        override val field = "transformPrompt"
    }
}

private enum class DirectionPicker(val title: String, val field: String) {
    ScopeKind("Scope kind", "scopeKind"),
    Posture("Posture", "posture"),
    Autonomy("Autonomy", "autonomy"),
}

/**
 * The minimum a new Direction needs, with the enum choices spelled out. The
 * server validates the same config; its errors are shown as sent.
 */
@Composable
private fun NewDirectionDialog(
    onCreate: (String, JSONObject) -> Unit,
    onDismiss: () -> Unit,
) {
    var id by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var scopeKind by remember { mutableStateOf("person") }
    var scopeValue by remember { mutableStateOf("") }
    var posture by remember { mutableStateOf("draft") }
    var autonomy by remember { mutableStateOf("draft") }
    var guidance by remember { mutableStateOf("") }
    var picker by remember { mutableStateOf<DirectionPicker?>(null) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("New Direction") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedTextField(
                    value = id,
                    onValueChange = { id = it },
                    label = { Text("Id, e.g. work/vendors") },
                    singleLine = true,
                )
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("Name") },
                    singleLine = true,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    TextButton(onClick = { picker = DirectionPicker.ScopeKind }) {
                        Text("Scope: $scopeKind")
                    }
                    TextButton(onClick = { picker = DirectionPicker.Posture }) {
                        Text("Posture: $posture")
                    }
                    TextButton(onClick = { picker = DirectionPicker.Autonomy }) {
                        Text("Autonomy: $autonomy")
                    }
                }
                OutlinedTextField(
                    value = scopeValue,
                    onValueChange = { scopeValue = it },
                    label = { Text("Scope value") },
                    singleLine = true,
                )
                OutlinedTextField(
                    value = guidance,
                    onValueChange = { guidance = it },
                    label = { Text("Guidance") },
                    minLines = 3,
                )
            }
        },
        confirmButton = {
            TextButton(
                enabled = id.isNotBlank() && name.isNotBlank() &&
                    scopeValue.isNotBlank() && guidance.isNotBlank(),
                onClick = {
                    val config = JSONObject()
                        .put("name", name)
                        .put("scope", JSONObject().put("kind", scopeKind).put("value", scopeValue))
                        .put("posture", posture)
                        .put("autonomy", autonomy)
                        .put("standard", guidance)
                    onCreate(id.trim(), config)
                },
            ) { Text("Create") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )

    val which = picker
    if (which != null) {
        PickerDialog(
            title = which.title,
            options = when (which) {
                DirectionPicker.ScopeKind -> SCOPE_KINDS
                DirectionPicker.Posture -> POSTURES
                DirectionPicker.Autonomy -> AUTONOMIES
            }.map { it to it },
            onPick = { value ->
                when (which) {
                    DirectionPicker.ScopeKind -> scopeKind = value
                    DirectionPicker.Posture -> posture = value
                    DirectionPicker.Autonomy -> autonomy = value
                }
                picker = null
            },
            onDismiss = { picker = null },
        )
    }
}
