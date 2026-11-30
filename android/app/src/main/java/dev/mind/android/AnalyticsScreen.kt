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
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

/**
 * Analytics — the same numbers the editor shows for the same window, with the
 * same meaning attached to each one. The phone prints them as rows instead of
 * drawing the SVG flow diagram; the numbers themselves are the ones the
 * extension reads from /metrics and /metrics/coverage.
 *
 * Absorb rate = absorbed ÷ signals. Override rate = discarded ÷ decided
 * (proposed + sent + discarded). The coverage curve is the weekly absorb rate
 * for explicit Directions, which is the claim that can fail.
 */
@Composable
fun AnalyticsScreen(
    client: MindClient,
    session: Session,
    onRejected: (MindException) -> Unit,
    onBack: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var window by rememberSaveable { mutableStateOf("7d") }
    var metrics by remember { mutableStateOf<MetricsPayload?>(null) }
    var coverage by remember { mutableStateOf<CoverageReport?>(null) }
    var coverageError by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun load() {
        scope.launch {
            busy = true
            try {
                metrics = client.metrics(window)
                error = null
            } catch (failure: Exception) {
                val refusal = failure as? MindException
                if (refusal != null && refusal.unauthorized) {
                    onRejected(refusal)
                    return@launch
                }
                error = failure.message ?: "Could not load the metrics."
            }
            try {
                coverage = client.coverage()
                coverageError = null
            } catch (failure: Exception) {
                coverageError = failure.message ?: "Coverage is unavailable."
            }
            busy = false
        }
    }

    LaunchedEffect(window) { load() }

    AreaScaffold(
        title = Area.Analytics.label,
        onBack = onBack,
        refreshing = busy,
        onRefresh = { load() },
        actions = {
            TextButton(onClick = { window = "7d" }) { Text("7 days") }
            TextButton(onClick = { window = "30d" }) { Text("30 days") }
        },
    ) {
        LazyColumn(modifier = Modifier.fillMaxSize()) {
            item(key = "notices") {
                Column(modifier = Modifier.fillMaxWidth()) { ErrorNotice(error) }
            }
            val m = metrics
            if (m == null) {
                item(key = "loading") {
                    EmptyText(if (busy) "Loading…" else "Analytics could not be read.")
                }
                return@LazyColumn
            }

            item(key = "summary") {
                Column(modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) {
                    KeyValue("Window", m.window)
                    KeyValue("Signals", m.signals.toString())
                    KeyValue("Thoughts", m.thoughts.toString())
                    KeyValue("Signals per Thought", m.ratio?.toString() ?: "—")
                    KeyValue("Absorbed", "${m.absorbed} (${m.absorbRate?.percent() ?: "—"})")
                    KeyValue("Override rate", m.overrideRate?.percent() ?: "—")
                    KeyValue("Average time to decision", durationLabel(m.avgTimeToDecisionMs))
                    KeyValue("Sends without revert", m.sendsWithoutRevert.toString())
                    Text(
                        "Absorb rate is absorbed ÷ signals; override rate is discarded ÷ decided.",
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
                    )
                }
            }

            item(key = "coverage-title") {
                SectionTitle("Coverage" + (coverage?.let { " (last ${it.weeks} weeks)" } ?: ""))
            }
            val c = coverage
            if (c == null) {
                item(key = "coverage-error") {
                    EmptyText(coverageError ?: "Coverage is unavailable.")
                }
            } else {
                item(key = "coverage") {
                    Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                        KeyValue("Overall absorb rate", c.overall?.percent() ?: "no traffic")
                        KeyValue("Target", c.target?.percent() ?: "—")
                        KeyValue(
                            "Latest week",
                            c.latest?.let {
                                "${dayLabel(it.weekStart)} · ${it.signals} signals · " +
                                    "${it.absorbed} absorbed · ${it.directions} Directions"
                            } ?: "—",
                        )
                        Text(
                            "Only explicit Directions count; the catch-all is left out, so the rate cannot rise without authored policy improving.",
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                }
                items(c.buckets, key = { "coverage:${it.weekStart}" }) { week ->
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 2.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(dayLabel(week.weekStart), style = MaterialTheme.typography.bodySmall)
                        Text(
                            "${week.absorbRate?.percent() ?: "—"} · ${week.absorbed}/${week.signals} · " +
                                "${week.directions} Directions",
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                }
            }

            item(key = "directions-title") { SectionTitle("By direction") }
            if (m.byDirection.isEmpty()) {
                item(key = "no-directions") { EmptyText("No Directions in this window.") }
            } else {
                items(m.byDirection, key = { "dir:${it.id}" }) { row ->
                    Card(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 3.dp)) {
                        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(row.name, style = MaterialTheme.typography.titleSmall)
                            Text(
                                "${row.signals} signals · ${row.absorbed} absorbed " +
                                    "(${row.absorbRate?.percent() ?: "—"}) · " +
                                    "${row.overrides} overrides (${row.overrideRate?.percent() ?: "—"})",
                                style = MaterialTheme.typography.bodySmall,
                            )
                        }
                    }
                }
            }

            item(key = "channels-title") { SectionTitle("By channel") }
            if (m.byChannel.isEmpty()) {
                item(key = "no-channels") { EmptyText("No signals in this window.") }
            } else {
                items(m.byChannel, key = { "channel:${it.adapter}" }) { row ->
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 3.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(row.adapter, style = MaterialTheme.typography.bodyMedium)
                        Text(row.count.toString(), style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }

            item(key = "daily-title") { SectionTitle("Daily volume") }
            if (m.dailyVolume.isEmpty()) {
                item(key = "no-days") { EmptyText("No signals yet.") }
            } else {
                items(m.dailyVolume, key = { "day:${it.day}" }) { row ->
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 2.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(dayLabel("${row.day}T00:00:00Z"), style = MaterialTheme.typography.bodySmall)
                        Text(row.count.toString(), style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }
    }
}