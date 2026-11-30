package dev.mind.android

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/**
 * Learnings — the operator's learning notes, the reclassification history, the
 * learning loop's insights, and the suggestions it produced.
 *
 * The notes and the history are readable here in full. Suggestions are shown
 * with their evidence and the edit they propose, but Accept and Reject stay in
 * the editor: those routes are closed to paired devices, so the phone says so
 * rather than offering a button that would fail on tap.
 */
@Composable
fun LearningsScreen(
    client: MindClient,
    session: Session,
    onRejected: (MindException) -> Unit,
    onBack: () -> Unit,
) {
    var openLearning by rememberSaveable { mutableStateOf<String?>(null) }

    val learnings = remoteState(onRejected) { client.learnings() }
    val insights = remoteState(onRejected) { client.insights() }
    val proposals = remoteState(onRejected) { client.proposals() }
    val history = remoteState(onRejected) { Payloads.reclassifications(client.events(kind = "signal.reclassified", range = "all")) }

    val selected = learnings.value?.learnings?.firstOrNull { it.id == openLearning }

    if (selected != null) {
        AreaScaffold(
            title = selected.title.take(40),
            onBack = { openLearning = null },
            backLabel = "Learnings",
            refreshing = learnings.busy,
            onRefresh = { learnings.refresh() },
        ) {
            LazyColumn(modifier = Modifier.fillMaxSize()) {
                item(key = "facts") {
                    Column(modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) {
                        KeyValue("Applies", selected.applies)
                        KeyValue("Direction", selected.direction ?: "Every Direction")
                        KeyValue("Enabled", if (selected.enabled) "Yes" else "No")
                        KeyValue("File", selected.path)
                        KeyValue("Saved", selected.updatedAt?.let { stamp(it) } ?: "—")
                    }
                }
                item(key = "body-title") { SectionTitle("Note") }
                item(key = "body") {
                    Text(
                        selected.body.ifBlank { "—" },
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                    )
                }
            }
        }
        return
    }

    AreaScaffold(
        title = Area.Learnings.label,
        onBack = onBack,
        refreshing = learnings.busy || insights.busy || proposals.busy || history.busy,
        onRefresh = {
            learnings.refresh(); insights.refresh(); proposals.refresh(); history.refresh()
        },
    ) {
        LazyColumn(modifier = Modifier.fillMaxSize()) {
            item(key = "notices") {
                Column(modifier = Modifier.fillMaxWidth()) {
                    ErrorNotice(learnings.error)
                    ErrorNotice(insights.error)
                    ErrorNotice(proposals.error)
                    ErrorNotice(history.error)
                    Notice(
                        "Learning notes and suggestions are written in the editor; Accept and Reject are not offered to a paired device.",
                    )
                }
            }

            item(key = "learnings-title") {
                SectionTitle("Learnings (${learnings.value?.learnings?.size ?: 0})")
            }
            val notes = learnings.value?.learnings.orEmpty()
            if (notes.isEmpty()) {
                item(key = "learnings-empty") {
                    EmptyText(if (learnings.busy) "Loading…" else "No learning notes yet.")
                }
            } else {
                items(notes, key = { "note:${it.id}" }) { note ->
                    Card(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Text(note.title, style = MaterialTheme.typography.titleSmall)
                            Text(
                                listOfNotNull(
                                    note.applies,
                                    note.direction,
                                    if (note.enabled) null else "disabled",
                                ).joinToString(" · "),
                                style = MaterialTheme.typography.labelSmall,
                            )
                            Text(note.body.replace(Regex("\\s+"), " ").take(180), style = MaterialTheme.typography.bodySmall)
                            TextButton(onClick = { openLearning = note.id }) { Text("Read") }
                        }
                    }
                }
            }
            learnings.value?.problems?.takeIf { it.isNotEmpty() }?.let { problems ->
                item(key = "problems-title") { SectionTitle("Skipped files") }
                items(problems, key = { "problem:$it" }) { problem ->
                    Text(problem, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 16.dp, vertical = 2.dp))
                }
            }

            item(key = "history-title") {
                SectionTitle("Reclassification history (${history.value?.size ?: 0})")
            }
            val reclassifications = history.value.orEmpty()
            if (reclassifications.isEmpty()) {
                item(key = "history-empty") { EmptyText("No signals have been reclassified.") }
            } else {
                items(reclassifications, key = { "history:${it.at}${it.signalId}" }) { row ->
                    Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                        Text(
                            "${row.fromDirectionId ?: "no Direction"} → ${row.toDirectionId}",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        Text(
                            listOfNotNull(stamp(row.at), row.reason).joinToString(" · "),
                            style = MaterialTheme.typography.labelSmall,
                        )
                    }
                }
            }

            item(key = "insights-title") { SectionTitle("Proposal insights") }
            val insightRows = insights.value.orEmpty()
            if (insightRows.isEmpty()) {
                item(key = "insights-empty") { EmptyText("No insights have been written yet.") }
            } else {
                items(insightRows, key = { "insight:${it.at}" }) { insight ->
                    Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                        Text(insight.insight, style = MaterialTheme.typography.bodyMedium)
                        Text(
                            "${stamp(insight.at)} · ${insight.proposalCount} suggestion" +
                                if (insight.proposalCount == 1) "" else "s",
                            style = MaterialTheme.typography.labelSmall,
                        )
                    }
                }
            }

            item(key = "proposals-title") {
                SectionTitle("Suggestions (${proposals.value?.size ?: 0})")
            }
            val suggestions = proposals.value.orEmpty()
            if (suggestions.isEmpty()) {
                item(key = "proposals-empty") { EmptyText("No suggestions in the last 30 days.") }
            } else {
                items(suggestions, key = { "proposal:${it.eventId}" }) { proposal ->
                    Card(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Text(
                                "${proposal.kind} ${proposal.field} · ${proposal.directionId ?: "new Direction"}",
                                style = MaterialTheme.typography.titleSmall,
                            )
                            Text(proposal.rationale, style = MaterialTheme.typography.bodySmall)
                            Text(
                                "${proposal.currentValue} → ${proposal.proposedValue}",
                                style = MaterialTheme.typography.bodySmall,
                            )
                            if (proposal.evidence.isNotBlank()) {
                                Text(proposal.evidence, style = MaterialTheme.typography.labelSmall)
                            }
                            Text(
                                "${proposal.status} · ${stamp(proposal.at)}",
                                style = MaterialTheme.typography.labelSmall,
                            )
                            proposal.yamlChange?.let {
                                Text(it, style = MaterialTheme.typography.labelSmall)
                            }
                        }
                    }
                }
            }
        }
    }
}