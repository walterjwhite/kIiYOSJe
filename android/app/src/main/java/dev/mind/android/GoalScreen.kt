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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import org.json.JSONObject

/**
 * One goal, the same page the editor opens from the Queue: description,
 * sub-goals, linked signals and dates, with rename, re-parent, focus, done and
 * delete. A linked signal can be acknowledged, unlinked, or moved to another
 * goal — each of those is its own recorded write.
 */
@Composable
fun GoalScreen(
    client: MindClient,
    goalId: String,
    session: Session,
    onRejected: (MindException) -> Unit,
    onBack: () -> Unit,
) {
    val grants = session.grants
    val scope = rememberCoroutineScope()
    var shownId by rememberSaveable { mutableStateOf(goalId) }
    var notice by remember { mutableStateOf<String?>(null) }
    var showRename by remember { mutableStateOf(false) }
    var showBody by remember { mutableStateOf(false) }
    var showNext by remember { mutableStateOf(false) }
    var showDates by remember { mutableStateOf(false) }
    var dateField by remember { mutableStateOf<String?>(null) }
    var showMove by remember { mutableStateOf(false) }
    var showDone by remember { mutableStateOf(false) }
    var showDelete by remember { mutableStateOf(false) }
    var moveSignalId by remember { mutableStateOf<String?>(null) }
    var openSignal by rememberSaveable { mutableStateOf<String?>(null) }

    if (openSignal != null) {
        SignalDetailScreen(
            client = client,
            signalId = openSignal.orEmpty(),
            session = session,
            onRejected = onRejected,
            backLabel = "Goal",
            onBack = { openSignal = null },
        )
        return
    }

    val goals = remoteState(onRejected) { client.goals() }
    val signals = remoteState(onRejected) { client.signals(range = "all", thoughtId = shownId) }
    val goal = goals.value?.firstOrNull { it.id == shownId }

    fun patch(changes: JSONObject) =
        scope.write(onRejected, { notice = it }, { goals.refresh() }) {
            client.patchThought(shownId, changes)
        }

    fun changed(block: suspend () -> Unit) =
        scope.write(onRejected, { notice = it }, { goals.refresh(); signals.refresh() }, block)

    AreaScaffold(
        title = goal?.title?.take(40) ?: "Goal",
        onBack = {
            if (shownId != goalId) shownId = goalId else onBack()
        },
        backLabel = "Back",
        refreshing = goals.busy || signals.busy,
        onRefresh = { goals.refresh(); signals.refresh() },
    ) {
        LazyColumn(modifier = Modifier.fillMaxSize()) {
            item(key = "notices") {
                Column(modifier = Modifier.fillMaxWidth()) {
                    Notice(grants.notice(Grants.CAPTURE, "rename, dates, done, acknowledge and delete are hidden"))
                    Notice(grants.notice(Grants.SETTINGS, "re-parenting, moving and unlinking signals are hidden"))
                    ErrorNotice(goals.error)
                    ErrorNotice(signals.error)
                    Notice(notice)
                }
            }

            val current = goal
            if (current == null) {
                item(key = "gone") {
                    EmptyText(
                        if (goals.busy) "Loading…" else
                            "This goal is no longer open. It may have been completed or deleted.",
                    )
                }
                return@LazyColumn
            }

            item(key = "facts") {
                Column(modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) {
                    KeyValue("Focus", if (current.focused) "In focus" else "Later")
                    KeyValue("Review", if (current.reviewAt == null) "—" else stamp(current.reviewAt))
                    KeyValue("Due", if (current.escalateBy == null) "—" else stamp(current.escalateBy))
                    KeyValue(
                        "Parent",
                        goals.value?.firstOrNull { it.id == current.parentId }?.title ?: "Top level",
                    )
                    if (current.resurfaced.isNotEmpty()) {
                        KeyValue("Why now", current.resurfaced.joinToString(", ").replace('_', ' '))
                    }
                }
            }

            item(key = "description-title") { SectionTitle("Description") }
            item(key = "description") {
                Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
                    Text(
                        current.body.ifBlank { "No description yet." },
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    if (grants.canCapture) {
                        TextButton(onClick = { showBody = true }) { Text("Edit description") }
                    }
                }
            }

            item(key = "next-title") { SectionTitle("Next action") }
            item(key = "next") {
                Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
                    Text(current.nextAction ?: "Not set.", style = MaterialTheme.typography.bodyMedium)
                    if (grants.canCapture) {
                        TextButton(onClick = { showNext = true }) { Text("Edit next action") }
                    }
                }
            }

            if (grants.canCapture) {
                item(key = "actions") {
                    Row(
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                        horizontalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        TextButton(onClick = { showRename = true }) { Text("Rename") }
                        TextButton(onClick = { showDates = true }) { Text("Dates") }
                        TextButton(
                            onClick = {
                                scope.write(onRejected, { notice = it }, { goals.refresh() }) {
                                    client.setFocused(shownId, !current.focused)
                                }
                            },
                        ) { Text(if (current.focused) "Move to Later" else "Put in focus") }
                        if (grants.canChangeSettings) {
                            TextButton(onClick = { showMove = true }) { Text("Move under…") }
                        }
                        TextButton(onClick = { showDone = true }) { Text("Done") }
                        TextButton(onClick = { showDelete = true }) { Text("Delete") }
                    }
                }
            }

            val children = goals.value.orEmpty().filter { it.parentId == shownId }
            item(key = "sub-title") { SectionTitle("Sub-goals (${children.size})") }
            if (children.isEmpty()) {
                item(key = "no-subs") { EmptyText("No sub-goals.") }
            } else {
                items(children, key = { "sub:${it.id}" }) { child ->
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 2.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            child.title,
                            style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier.weight(1f),
                        )
                        TextButton(onClick = { shownId = child.id }) { Text("Open") }
                    }
                }
            }

            item(key = "signals-title") {
                SectionTitle("Linked signals (${signals.value?.size ?: 0})")
            }
            val linked = signals.value.orEmpty()
            if (linked.isEmpty()) {
                item(key = "no-signals") { EmptyText("Nothing is linked to this goal.") }
            } else {
                items(linked, key = { "signal:${it.id}" }) { signal ->
                    Card(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(3.dp),
                        ) {
                            Text(signal.sender, style = MaterialTheme.typography.titleSmall)
                            signal.subject?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
                            Text(
                                signal.summary ?: signal.body.take(140),
                                style = MaterialTheme.typography.bodySmall,
                            )
                            Text(signal.disposition, style = MaterialTheme.typography.labelSmall)
                            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                TextButton(onClick = { openSignal = signal.id }) { Text("Open") }
                                if (grants.canCapture) {
                                    TextButton(onClick = { changed { client.acknowledge(signal.id) } }) {
                                        Text("Acknowledge")
                                    }
                                }
                                if (grants.canChangeSettings) {
                                    TextButton(onClick = { changed { client.unlinkSignal(signal.id) } }) {
                                        Text("Unlink")
                                    }
                                    TextButton(onClick = { moveSignalId = signal.id }) { Text("Move") }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showRename) {
        TextPromptDialog(
            title = "Rename goal",
            label = "Title",
            initial = goal?.title.orEmpty(),
            onSave = { title ->
                showRename = false
                patch(JSONObject().put("title", title))
            },
            onDismiss = { showRename = false },
        )
    }
    if (showBody) {
        TextPromptDialog(
            title = "Description",
            label = "What is this goal?",
            initial = goal?.body.orEmpty(),
            multiline = true,
            onSave = { text ->
                showBody = false
                patch(JSONObject().put("body", text))
            },
            onDismiss = { showBody = false },
        )
    }
    if (showNext) {
        TextPromptDialog(
            title = "Next action",
            label = "What is the next step?",
            initial = goal?.nextAction.orEmpty(),
            onSave = { text ->
                showNext = false
                patch(JSONObject().put("nextAction", text))
            },
            onDismiss = { showNext = false },
        )
    }
    if (showDates) {
        PickerDialog(
            title = "Which date?",
            options = listOf(
                "set:reviewAt" to "Review on…",
                "set:escalateBy" to "Due by…",
                "clear:reviewAt" to "Clear review date",
                "clear:escalateBy" to "Clear deadline",
            ),
            onPick = { choice ->
                showDates = false
                val (verb, field) = choice.split(":", limit = 2)
                if (verb == "clear") patch(JSONObject().put(field, JSONObject.NULL)) else dateField = field
            },
            onDismiss = { showDates = false },
        )
    }
    val field = dateField
    if (field != null) {
        TextPromptDialog(
            title = if (field == "reviewAt") "Review on" else "Due by",
            label = "Date, YYYY-MM-DD",
            initial = (if (field == "reviewAt") goal?.reviewAt else goal?.escalateBy)?.take(10)
                ?: LocalDate.now().toString(),
            onSave = { text ->
                dateField = null
                val day = runCatching { LocalDate.parse(text.trim()) }.getOrNull()
                if (day == null) {
                    notice = "That is not a date. Use YYYY-MM-DD."
                } else {
                    val iso = day.atTime(LocalTime.of(9, 0))
                        .atZone(ZoneId.systemDefault()).toInstant().toString()
                    patch(JSONObject().put(field, iso))
                }
            },
            onDismiss = { dateField = null },
        )
    }
    if (showMove) {
        val all = goals.value.orEmpty()
        val blocked = descendants(all, shownId) + shownId
        PickerDialog(
            title = "Move under…",
            options = listOf("" to "Top level") +
                all.filter { it.id !in blocked }.map { it.id to it.title },
            onPick = { parent ->
                showMove = false
                patch(
                    JSONObject().put(
                        "parentId",
                        if (parent.isEmpty()) JSONObject.NULL else parent,
                    ),
                )
            },
            onDismiss = { showMove = false },
        )
    }
    val moving = moveSignalId
    if (moving != null) {
        PickerDialog(
            title = "Move signal to which goal?",
            options = goals.value.orEmpty().filter { it.id != shownId }.map { it.id to it.title },
            onPick = { target ->
                moveSignalId = null
                changed { client.linkSignal(moving, target) }
            },
            onDismiss = { moveSignalId = null },
        )
    }
    if (showDone) {
        PickerDialog(
            title = "Mark done",
            options = listOf(
                "parent" to "Done — move open sub-goals up a level",
                "done" to "Done — mark sub-goals done too",
            ),
            onPick = { choice ->
                showDone = false
                scope.write(onRejected, { notice = it }, { onBack() }) {
                    client.finishGoal(shownId, subGoalsDone = choice == "done")
                }
            },
            onDismiss = { showDone = false },
        )
    }
    if (showDelete) {
        ConfirmDialog(
            title = "Delete \"${goal?.title ?: "goal"}\"?",
            text = "Made by mistake. Its sub-goals are deleted too; its signals are unlinked, not deleted.",
            confirmLabel = "Delete",
            onConfirm = {
                showDelete = false
                scope.write(onRejected, { notice = it }, { onBack() }) { client.deleteGoal(shownId) }
            },
            onDismiss = { showDelete = false },
        )
    }
}