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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import java.text.DateFormat
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.util.Date
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * The Queue: the goals being worked and the items waiting on the operator.
 *
 * This mirrors the editor's two parts. The goal list is the focus set by
 * default; the Focus toggle shows every open goal. Goals outside focus come
 * back under "Needs a look" when a date nears or a signal arrives, and a goal
 * nobody has touched is offered back once with Keep / Later / Drop. Below the
 * goals are the drafts and signals the server has queued.
 *
 * Everything a token cannot do is absent with one line naming the permission.
 * A 401 leaves for pairing. A dead connection shows the cached queue with its
 * age, and a write while offline is refused rather than queued.
 */
@Composable
fun QueueScreen(
    client: MindClient,
    store: TokenStore,
    session: Session,
    onRejected: (MindException) -> Unit,
    onBack: () -> Unit,
) {
    var openGoalId by rememberSaveable { mutableStateOf<String?>(null) }
    if (openGoalId != null) {
        GoalScreen(
            client = client,
            goalId = openGoalId.orEmpty(),
            session = session,
            onRejected = onRejected,
            onBack = { openGoalId = null },
        )
        return
    }

    val grants = session.grants
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current.lifecycle

    var items by remember { mutableStateOf<List<QueueItem>>(emptyList()) }
    var queueError by remember { mutableStateOf<String?>(null) }
    var queueBusy by remember { mutableStateOf(false) }
    var staleAt by remember { mutableStateOf<Long?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var focusOnly by rememberSaveable { mutableStateOf(true) }
    var showCapture by remember { mutableStateOf(false) }
    var showNewGoal by remember { mutableStateOf(false) }
    var confirmDelete by rememberSaveable { mutableStateOf<String?>(null) }

    val goals = remoteState(onRejected) { client.goals() }
    // /summary needs render; without it the Queue simply omits the absorbed count.
    val summary = remoteState(onRejected) {
        if (session.grants.canRender) client.summary() else null
    }
    val display = remoteState(onRejected) { client.display() }

    fun load() {
        scope.launch {
            queueBusy = true
            try {
                val snapshot = client.queue()
                store.cacheQueue(snapshot.raw)
                items = snapshot.items
                staleAt = null
                queueError = null
            } catch (error: Exception) {
                if (error is MindException && error.unauthorized) {
                    onRejected(error)
                    return@launch
                }
                val cached = store.cachedQueue()
                if (cached != null) {
                    items = MindClient.parseQueue(cached.first)
                    staleAt = cached.second
                }
                queueError = error.message ?: "Could not reach the server"
            } finally {
                queueBusy = false
            }
        }
    }

    fun refreshAll() {
        load()
        goals.refresh()
        summary.refresh()
    }

    fun write(block: suspend () -> Unit) =
        scope.write(onRejected, { notice = it }, { refreshAll() }, block)

    LaunchedEffect(Unit) { load() }
    LaunchedEffect(Unit) {
        // A bounded refresh while the app is in front; nothing runs in the background.
        while (true) {
            delay(30_000)
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) load()
        }
    }

    // Live updates from the server's own event stream. When it is unreachable the
    // interval above is the fallback and the stream retries quietly. The stream is
    // closed while the app is in the background: keying the effect on the lifecycle
    // state cancels it on stop and starts a fresh one on return.
    val live = remember { Channel<Unit>(Channel.CONFLATED) }
    val started by lifecycle.currentStateAsState()
    LaunchedEffect(client, started) {
        if (!started.isAtLeast(Lifecycle.State.STARTED)) return@LaunchedEffect
        while (true) {
            client.streamEvents { live.trySend(Unit) }
            delay(5_000)
        }
    }
    LaunchedEffect(live) {
        for (ignored in live) {
            delay(400)
            load()
            goals.refresh()
            summary.refresh()
        }
    }

    val allGoals = goals.value.orEmpty()
    val focus = allGoals.filter { it.focused }
    val later = allGoals.filter { !it.focused }
    val prune = later.filter { it.stale }
    val newSignalLook = later.filter { !it.stale && "new_signal" in it.resurfaced }
    val needsLook = later.filter { !it.stale && it.resurfaced.isNotEmpty() && "new_signal" !in it.resurfaced }
    val shown = if (focusOnly) focus else allGoals
    val counts = "${focus.size} in focus · ${later.size} later · ${needsLook.size + newSignalLook.size} need a look"
    val nowIso = java.time.Instant.now().toString()
    val overdue = allGoals.count { it.escalateBy != null && it.escalateBy <= nowIso }
    val reviewDue = allGoals.count { it.reviewAt != null && it.reviewAt <= nowIso }
    val showSubject = display.value?.showSubject ?: true

    AreaScaffold(
        title = Area.Queue.label,
        onBack = onBack,
        refreshing = queueBusy || goals.busy || summary.busy,
        onRefresh = { refreshAll() },
        onResume = { refreshAll() },
        actions = {
            if (grants.canCapture) {
                TextButton(onClick = { showNewGoal = true }) { Text("Goal") }
                TextButton(onClick = { showCapture = true }) { Text("Capture") }
            }
        },
    ) {
        LazyColumn(modifier = Modifier.fillMaxSize()) {
            item(key = "strip") {
                Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
                    Text(counts, style = MaterialTheme.typography.bodySmall)
                    if (overdue > 0 || reviewDue > 0) {
                        Text(
                            listOfNotNull(
                                "$overdue overdue".takeIf { overdue > 0 },
                                "$reviewDue due for review".takeIf { reviewDue > 0 },
                            ).joinToString(" · "),
                            style = MaterialTheme.typography.labelSmall,
                        )
                    }
                    summary.value?.let {
                        Text(
                            "${it.absorbedToday} handled without reaching you today",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        TextButton(onClick = { focusOnly = !focusOnly }) {
                            Text(if (focusOnly) "Show every goal" else "Show focus only")
                        }
                        TextButton(onClick = { showNewGoal = true }, enabled = grants.canCapture) {
                            Text("New goal")
                        }
                    }
                }
            }

            item(key = "notices") {
                Column(modifier = Modifier.fillMaxWidth()) {
                    Notice(grants.notice(Grants.CAPTURE, "new goals, rename, dates, done and delete are hidden"))
                    Notice(grants.notice(Grants.SEND, "approve and discard are hidden"))
                    ErrorNotice(goals.error)
                    ErrorNotice(queueError)
                    staleAt?.let {
                        Notice(
                            "Offline — showing the queue cached " +
                                DateFormat.getDateTimeInstance().format(Date(it)),
                        )
                    }
                    Notice(notice)
                }
            }

            if (prune.isNotEmpty()) {
                item(key = "prune-title") { SectionTitle("Still want these?") }
                items(prune, key = { "prune:${it.id}" }) { goal ->
                    MindCard(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Text(goal.title, style = MaterialTheme.typography.titleSmall)
                            Text("No activity for a while.", style = MaterialTheme.typography.bodySmall)
                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                for (choice in listOf("keep", "later", "drop")) {
                                    TextButton(
                                        enabled = grants.canCapture,
                                        onClick = { write { client.pruneGoal(goal.id, choice) } },
                                    ) { Text(choice.replaceFirstChar { it.uppercase() }) }
                                }
                            }
                        }
                    }
                }
            }

            if (newSignalLook.isNotEmpty()) {
                item(key = "new-signal-title") { SectionTitle("New signal arrived") }
                items(newSignalLook, key = { "new:${it.id}" }) { goal ->
                    GoalCard(goal, 0, allGoals, client, session, onRejected, ::refreshAll, { notice = it }, { openGoalId = it })
                }
            }
            if (needsLook.isNotEmpty()) {
                item(key = "look-title") { SectionTitle("Needs a look") }
                items(needsLook, key = { "look:${it.id}" }) { goal ->
                    GoalCard(goal, 0, allGoals, client, session, onRejected, ::refreshAll, { notice = it }, { openGoalId = it })
                }
            }

            item(key = "goals-title") { SectionTitle(if (focusOnly) "In focus" else "Goals") }
            if (shown.isEmpty() && allGoals.isNotEmpty()) {
                item(key = "no-focus") {
                    EmptyText("Nothing in focus. Show every goal to pick the next set.")
                }
            } else if (allGoals.isEmpty()) {
                item(key = "no-goals") { EmptyText("No goals yet. Add one above.") }
            } else {
                val tree = treeOf(allGoals, shown)
                items(tree, key = { "goal:${it.first.id}" }) { (goal, depth) ->
                    GoalCard(goal, depth, allGoals, client, session, onRejected, ::refreshAll, { notice = it }, { openGoalId = it })
                }
            }

            item(key = "waiting-title") { SectionTitle("Waiting on you (${items.size})") }
            if (items.isEmpty()) {
                item(key = "no-items") {
                    EmptyText(if (queueBusy) "Loading…" else "Nothing is waiting.")
                }
            } else {
                items(items, key = { "item:${it.id}" }) { item ->
                    QueueItemCard(
                        item = item,
                        grants = grants,
                        showSubject = showSubject,
                        onApprove = { actionId -> write { client.approve(actionId, item.draftHash) } },
                        onDiscard = { actionId -> write { client.discard(actionId) } },
                        onAcknowledge = { write { client.acknowledge(item.signalId) } },
                        onOpenGoal = item.goalId?.let { id -> { openGoalId = id } },
                    )
                    Divider()
                }
            }
        }
    }

    if (showCapture) {
        TextPromptDialog(
            title = "Capture a thought",
            label = "What is it?",
            multiline = true,
            onSave = { text ->
                showCapture = false
                write { client.capture(text.lineSequence().first(), text) }
            },
            onDismiss = { showCapture = false },
        )
    }
    if (showNewGoal) {
        TextPromptDialog(
            title = "New goal",
            label = "Goal title",
            onSave = { title ->
                showNewGoal = false
                write { client.createGoal(title) }
            },
            onDismiss = { showNewGoal = false },
        )
    }
    val deleting = confirmDelete
    if (deleting != null) {
        val goal = allGoals.firstOrNull { it.id == deleting }
        ConfirmDialog(
            title = "Delete \"${goal?.title ?: "goal"}\"?",
            text = "Made by mistake. Its sub-goals are deleted too; its signals are unlinked, not deleted.",
            confirmLabel = "Delete",
            onConfirm = {
                confirmDelete = null
                write { client.deleteGoal(deleting) }
            },
            onDismiss = { confirmDelete = null },
        )
    }
}

/**
 * One goal card. The actions are shared with the goal's own page; the phone has
 * no drag and drop, so re-parenting is an explicit "Move under…" picker.
 */
@Composable
private fun GoalCard(
    goal: GoalRow,
    depth: Int,
    goals: List<GoalRow>,
    client: MindClient,
    session: Session,
    onRejected: (MindException) -> Unit,
    onChanged: () -> Unit,
    onNotice: (String) -> Unit,
    onOpen: (String) -> Unit,
) {
    val grants = session.grants
    val scope = rememberCoroutineScope()
    var dialog by remember { mutableStateOf<GoalDialog?>(null) }

    fun patch(changes: JSONObject) =
        scope.write(onRejected, onNotice, onChanged) { client.patchThought(goal.id, changes) }

    MindCard(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = (16 + depth * 16).dp, end = 16.dp, top = 4.dp, bottom = 4.dp),
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(goal.title, style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
                if (goal.escalateBy != null) {
                    Text("Due ${dayLabel(goal.escalateBy)}", style = MaterialTheme.typography.labelSmall)
                }
                if (goal.stale) Text("Stale", style = MaterialTheme.typography.labelSmall)
            }
            if (!goal.focused) {
                Text(
                    "Later",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            goal.nextAction?.let { Text("Next: $it", style = MaterialTheme.typography.bodySmall) }
            val why = goal.resurfaced.filter { it != "new_signal" }
            if (why.isNotEmpty()) {
                Text(
                    "Why: ${why.joinToString(", ").replace('_', ' ')}",
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            TextButton(onClick = { onOpen(goal.id) }) { Text("Open") }
            if (grants.canCapture) {
                // Six labels do not fit one phone row; ActionRow wraps the rest.
                ActionRow {
                    TextButton(
                        onClick = {
                            scope.write(onRejected, onNotice, onChanged) {
                                client.setFocused(goal.id, !goal.focused)
                            }
                        },
                    ) { Text(if (goal.focused) "Later" else "Focus") }
                    TextButton(onClick = { dialog = GoalDialog.Rename }) { Text("Rename") }
                    TextButton(onClick = { dialog = GoalDialog.Dates }) { Text("Dates") }
                    TextButton(onClick = { dialog = GoalDialog.Move }) { Text("Move under…") }
                    TextButton(onClick = { dialog = GoalDialog.Done }) { Text("Done") }
                    TextButton(onClick = { dialog = GoalDialog.Delete }) { Text("Delete") }
                }
            }
        }
    }

    when (val current = dialog) {
        null -> Unit
        GoalDialog.Rename -> TextPromptDialog(
            title = "Rename goal",
            label = "Title",
            initial = goal.title,
            onSave = { title ->
                dialog = null
                patch(JSONObject().put("title", title))
            },
            onDismiss = { dialog = null },
        )
        GoalDialog.Dates -> PickerDialog(
            title = "Which date?",
            options = listOf(
                "set:reviewAt" to "Review on…",
                "set:escalateBy" to "Due by…",
                "clear:reviewAt" to "Clear review date",
                "clear:escalateBy" to "Clear deadline",
            ),
            onPick = { choice ->
                val (verb, field) = choice.split(":", limit = 2)
                if (verb == "clear") {
                    dialog = null
                    patch(JSONObject().put(field, JSONObject.NULL))
                } else {
                    dialog = GoalDialog.DateValue(field)
                }
            },
            onDismiss = { dialog = null },
        )
        is GoalDialog.DateValue -> TextPromptDialog(
            title = if (current.field == "reviewAt") "Review on" else "Due by",
            label = "Date, YYYY-MM-DD",
            initial = goal.reviewAt?.take(10).orEmpty().ifEmpty { LocalDate.now().toString() },
            onSave = { text ->
                dialog = null
                val day = runCatching { LocalDate.parse(text.trim()) }.getOrNull()
                if (day == null) {
                    onNotice("That is not a date. Use YYYY-MM-DD.")
                } else {
                    val iso = day.atTime(LocalTime.of(9, 0)).atZone(ZoneId.systemDefault()).toInstant().toString()
                    patch(JSONObject().put(current.field, iso))
                }
            },
            onDismiss = { dialog = null },
        )
        GoalDialog.Move -> {
            val blocked = descendants(goals, goal.id) + goal.id
            val options = listOf("" to "Top level") +
                goals.filter { it.id !in blocked }.map { it.id to it.title }
            PickerDialog(
                title = "Move under…",
                options = options,
                onPick = { parentId ->
                    dialog = null
                    patch(
                        JSONObject().put(
                            "parentId",
                            if (parentId.isEmpty()) JSONObject.NULL else parentId,
                        ),
                    )
                },
                onDismiss = { dialog = null },
            )
        }
        GoalDialog.Done -> PickerDialog(
            title = "Mark \"${goal.title}\" done",
            options = listOf(
                "parent" to "Done — move open sub-goals up a level",
                "done" to "Done — mark sub-goals done too",
            ),
            onPick = { choice ->
                dialog = null
                scope.write(onRejected, onNotice, onChanged) {
                    client.finishGoal(goal.id, subGoalsDone = choice == "done")
                }
            },
            onDismiss = { dialog = null },
        )
        GoalDialog.Delete -> ConfirmDialog(
            title = "Delete \"${goal.title}\"?",
            text = "Made by mistake. Its sub-goals are deleted too; its signals are unlinked, not deleted.",
            confirmLabel = "Delete",
            onConfirm = {
                dialog = null
                scope.write(onRejected, onNotice, onChanged) { client.deleteGoal(goal.id) }
            },
            onDismiss = { dialog = null },
        )
    }
}

private sealed interface GoalDialog {
    data object Rename : GoalDialog

    data object Dates : GoalDialog

    data class DateValue(val field: String) : GoalDialog

    data object Move : GoalDialog

    data object Done : GoalDialog

    data object Delete : GoalDialog
}

/** Signs the operator can act on from the Queue listing. */
@Composable
private fun QueueItemCard(
    item: QueueItem,
    grants: Grants,
    showSubject: Boolean,
    onApprove: (String) -> Unit,
    onDiscard: (String) -> Unit,
    onAcknowledge: () -> Unit,
    onOpenGoal: (() -> Unit)?,
) {
    MindCard(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(item.sender.ifBlank { "mind" }, style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
                if (item.bucket.isNotBlank()) {
                    Text(item.bucket, style = MaterialTheme.typography.labelSmall)
                }
            }
            if (showSubject) item.subject?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
            Text(item.summary, style = MaterialTheme.typography.bodyMedium)
            item.draftPreview?.let { Text("Draft: $it", style = MaterialTheme.typography.bodySmall) }
            item.bucketReason?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
            item.plannedFor?.let { Text("Planned for $it", style = MaterialTheme.typography.labelSmall) }
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                val actionId = item.actionId
                if (grants.canSend && item.type == "reply" && actionId != null) {
                    TextButton(onClick = { onApprove(actionId) }) { Text("Approve") }
                    TextButton(onClick = { onDiscard(actionId) }) { Text("Discard") }
                }
                if (grants.canCapture && item.type != "reply") {
                    TextButton(onClick = onAcknowledge) { Text("Acknowledge") }
                }
                if (onOpenGoal != null) {
                    TextButton(onClick = onOpenGoal) { Text("Goal") }
                }
            }
        }
    }
}

/** Goals flattened for the list, with their depth under a parent. */
fun treeOf(goals: List<GoalRow>, roots: List<GoalRow>): List<Pair<GoalRow, Int>> {
    val byParent = goals.groupBy { it.parentId }
    val out = mutableListOf<Pair<GoalRow, Int>>()
    val seen = mutableSetOf<String>()

    fun walk(goal: GoalRow, depth: Int) {
        if (!seen.add(goal.id)) return
        out += goal to depth
        byParent[goal.id]?.forEach { walk(it, depth + 1) }
    }

    roots.forEach { walk(it, 0) }
    // A goal whose parent is closed still belongs on screen, at the top.
    goals.filter { it.parentId == null || goals.none { parent -> parent.id == it.parentId } }
        .forEach { walk(it, 0) }
    return out
}

/** The ids at every level below [id]; a move may not target one of them. */
fun descendants(goals: List<GoalRow>, id: String): Set<String> {
    val out = mutableSetOf<String>()
    val queue = ArrayDeque(goals.filter { it.parentId == id }.map { it.id })
    while (queue.isNotEmpty()) {
        val next = queue.removeFirst()
        if (!out.add(next)) continue
        queue.addAll(goals.filter { it.parentId == next }.map { it.id })
    }
    return out
}