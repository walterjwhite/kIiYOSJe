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

/**
 * Map — the signals the machine could not place on a goal, and the one job
 * this screen has: attach them. The phone has no drag and drop, so a signal is
 * assigned from an explicit goal picker; the server still validates the link.
 *
 * Also here are the mail moves waiting for a decision (a pull request or issue
 * closed). Keeping one is allowed to a paired device; moving mail to Trash is
 * not, and the button is absent with a line saying so.
 */
@Composable
fun MapScreen(
    client: MindClient,
    session: Session,
    onRejected: (MindException) -> Unit,
    onBack: () -> Unit,
) {
    val grants = session.grants
    val scope = rememberCoroutineScope()
    var notice by remember { mutableStateOf<String?>(null) }
    var assignSignal by rememberSaveable { mutableStateOf<String?>(null) }
    var openSignal by rememberSaveable { mutableStateOf<String?>(null) }

    if (openSignal != null) {
        SignalDetailScreen(
            client = client,
            signalId = openSignal.orEmpty(),
            session = session,
            onRejected = onRejected,
            backLabel = "Map",
            onBack = { openSignal = null },
        )
        return
    }

    val items = remoteState(onRejected) { client.queue().items }
    val goals = remoteState(onRejected) { client.goals() }
    val moves = remoteState(onRejected) { client.resolutions() }
    val display = remoteState(onRejected) { client.display() }

    fun write(block: suspend () -> Unit) =
        scope.write(onRejected, { notice = it }, { items.refresh(); moves.refresh() }, block)

    val queue = items.value.orEmpty()
    val allGoals = goals.value.orEmpty()
    val unlinked = queue.filter { it.goalId == null }
    val pending = moves.value.orEmpty().filter { it.status == "trash_pending" }

    AreaScaffold(
        title = Area.Map.label,
        onBack = onBack,
        refreshing = items.busy || goals.busy || moves.busy,
        onRefresh = { items.refresh(); goals.refresh(); moves.refresh() },
    ) {
        LazyColumn(modifier = Modifier.fillMaxSize()) {
            item(key = "notices") {
                Column(modifier = Modifier.fillMaxWidth()) {
                    Notice(grants.notice(Grants.SETTINGS, "assigning a signal to a goal is hidden"))
                    Notice(grants.notice(Grants.SEND, "approve and discard are hidden"))
                    ErrorNotice(items.error)
                    ErrorNotice(goals.error)
                    ErrorNotice(moves.error)
                    Notice(notice)
                }
            }

            if (pending.isNotEmpty()) {
                item(key = "moves-title") { SectionTitle("Ready to move to Trash") }
                items(pending, key = { "move:${it.id}" }) { move ->
                    Card(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Text(move.sender, style = MaterialTheme.typography.titleSmall)
                            Text(move.subject ?: "(no subject)", style = MaterialTheme.typography.bodyMedium)
                            move.rule?.let { Text(it, style = MaterialTheme.typography.labelSmall) }
                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                TextButton(
                                    enabled = grants.canCapture,
                                    onClick = { write { client.resolution(move.id, "keep") } },
                                ) { Text("Keep") }
                                Text(
                                    "Move to Trash needs the editor",
                                    style = MaterialTheme.typography.labelSmall,
                                )
                            }
                        }
                    }
                }
            }

            item(key = "goals-title") { SectionTitle("Goals (${allGoals.size})") }
            if (allGoals.isEmpty()) {
                item(key = "no-goals") { EmptyText("No goals yet. Create one in the Queue.") }
            } else {
                val roots = allGoals.filter { parent ->
                    parent.parentId == null || allGoals.none { it.id == parent.parentId }
                }
                items(treeOf(allGoals, roots), key = { "goal:${it.first.id}" }) { (goal, depth) ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(start = (16 + depth * 16).dp, end = 16.dp, top = 4.dp, bottom = 4.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(goal.title, style = MaterialTheme.typography.bodyLarge)
                            val linked = queue.count { it.goalId == goal.id }
                            Text(
                                buildString {
                                    if (goal.focused) append("In focus")
                                    if (linked > 0) {
                                        if (isNotEmpty()) append(" · ")
                                        append("$linked signal${if (linked == 1) "" else "s"}")
                                    }
                                }.ifBlank { "No waiting signals" },
                                style = MaterialTheme.typography.labelSmall,
                            )
                        }
                        TextButton(
                            enabled = grants.canChangeSettings && assignSignal != null,
                            onClick = {
                                val signalId = assignSignal ?: return@TextButton
                                assignSignal = null
                                write { client.linkSignal(signalId, goal.id) }
                            },
                        ) { Text("Assign") }
                    }
                }
            }

            item(key = "signals-title") { SectionTitle("Signals to map (${unlinked.size})") }
            if (unlinked.isEmpty()) {
                item(key = "no-signals") {
                    EmptyText("Nothing to map. Signals that match no goal appear here.")
                }
            } else {
                items(unlinked, key = { "map:${it.id}" }) { item ->
                    Card(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Text(item.sender, style = MaterialTheme.typography.titleSmall)
                            if (display.value?.showSubject ?: true) {
                                item.subject?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
                            }
                            Text(item.summary, style = MaterialTheme.typography.bodySmall)
                            Text(item.bucket, style = MaterialTheme.typography.labelSmall)
                            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                TextButton(onClick = { assignSignal = item.signalId }) { Text("Assign to goal…") }
                                TextButton(onClick = { openSignal = item.signalId }) { Text("View signal") }
                                if (grants.canSend && item.type == "reply" && item.actionId != null) {
                                    TextButton(
                                        onClick = {
                                            write { client.approve(item.actionId, item.draftHash) }
                                        },
                                    ) { Text("Approve") }
                                    TextButton(
                                        onClick = { write { client.discard(item.actionId) } },
                                    ) { Text("Discard") }
                                }
                                if (grants.canCapture && item.type != "reply") {
                                    TextButton(
                                        onClick = { write { client.acknowledge(item.signalId) } },
                                    ) { Text("Acknowledge") }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    val assigning = assignSignal
    if (assigning != null) {
        PickerDialog(
            title = "Assign to which goal?",
            options = allGoals.map { it.id to it.title },
            onPick = { goalId ->
                assignSignal = null
                write { client.linkSignal(assigning, goalId) }
            },
            onDismiss = { assignSignal = null },
        )
    }
}