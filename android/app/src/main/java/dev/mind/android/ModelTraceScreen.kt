package dev.mind.android

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** The ranges the extension's Model Trace offers, in its order. */
private val TRACE_RANGES = listOf(
    "1h" to "Last hour",
    "4h" to "Last 4 hours",
    "12h" to "Last 12 hours",
    "today" to "Today",
    "7d" to "7 days",
    "30d" to "30 days",
)

private val GREEN = Color(0xFF1A7F37)
private val PURPLE = Color(0xFFA371F7)

/** The same two hues, lightened so they keep their contrast on a dark surface. */
private val GREEN_DARK = Color(0xFF3FB950)
private val PURPLE_DARK = Color(0xFFBC8CFF)

/**
 * Model Trace — the extension's screen, on the phone.
 *
 * The editor draws an interactive graph of what actually happened: the pipeline
 * steps, the models that served them, and where signals ended up, followed by a
 * table of calls and a table of processed signals. This screen keeps that shape
 * and those numbers. The graph is the same diagram, at the same scale, inside a
 * horizontal scroll because a phone is narrower than the drawing; the tables
 * become stacked rows, since eight columns do not fit.
 *
 * Prompt and message text are never recorded, so nothing here can show one.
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
    var signals by remember { mutableStateOf<List<TraceSignal>>(emptyList()) }
    var lookup by remember { mutableStateOf<Map<String, SignalRow>>(emptyMap()) }
    var goalLinks by remember { mutableStateOf<Map<String, TraceGoal>>(emptyMap()) }
    var running by remember { mutableStateOf<List<TraceRunning>>(emptyList()) }
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    suspend fun load(showBusy: Boolean = true) {
        if (showBusy) busy = true
        try {
            signals = Payloads.trace(client.events(kind = "signal.processed", range = range, limit = 500))
            // Who each signal was and which goal it is linked to. Neither wait
            // on the graph: a failed lookup leaves ids and dispositions only.
            lookup = runCatching { client.signals(range) }.getOrDefault(emptyList()).associateBy { it.id }
            goalLinks = runCatching { traceGoalLinks(lookup, client.goals()) }.getOrDefault(emptyMap())
            // Calls asked for and not finished yet: always the last hour, as in the editor.
            running = runCatching {
                val started = client.events(kind = "ai.call.started", range = "1h", limit = 200)
                val finished = client.events(kind = "ai.call.finished", range = "1h", limit = 200)
                Payloads.runningCalls(started, finished, System.currentTimeMillis())
            }.getOrDefault(emptyList())
            now = System.currentTimeMillis()
            error = null
        } catch (failure: Exception) {
            val refusal = failure as? MindException
            if (refusal != null && refusal.unauthorized) {
                onRejected(refusal)
                return
            }
            error = failure.message ?: "Could not read the trace."
        } finally {
            busy = false
        }
    }

    LaunchedEffect(range) { load() }

    // Elapsed times tick every second; while a call is in flight the screen
    // reloads every five, so a finished call drops off by itself.
    LaunchedEffect(running.isNotEmpty()) {
        if (running.isEmpty()) return@LaunchedEffect
        var seconds = 0
        while (true) {
            delay(1_000)
            now = System.currentTimeMillis()
            seconds++
            if (seconds >= 5) {
                seconds = 0
                load(showBusy = false)
            }
        }
    }

    val summary = remember(signals, goalLinks) { traceSummary(signals, goalLinks) }

    AreaScaffold(
        title = Area.ModelTrace.label,
        onBack = onBack,
        refreshing = busy,
        onRefresh = { scope.launch { load() } },
        actions = {
            for ((id, label) in TRACE_RANGES) {
                FilterChip(
                    selected = range == id,
                    onClick = { range = id },
                    label = { Text(label, style = MaterialTheme.typography.labelSmall) },
                )
            }
        },
    ) {
        LazyColumn(modifier = Modifier.fillMaxSize()) {
            item(key = "notices") {
                Column(modifier = Modifier.fillMaxWidth()) {
                    ErrorNotice(error)
                    Notice("Only sizes and outcomes are recorded here; no prompt or message text is shown.")
                }
            }
            item(key = "verdict") { TraceVerdict(summary) }
            item(key = "stats") { TraceStats(summary) }
            item(key = "graph") { TraceGraph(summary) }
            item(key = "graph-hint") {
                Text(
                    "Scroll the diagram sideways to see the whole pipeline.",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 16.dp),
                )
            }

            if (running.isNotEmpty()) {
                item(key = "running-title") { SectionTitle("Running now") }
                items(running, key = { "run:${it.callId}" }) { call ->
                    TraceRunningLine(call, now, lookup)
                }
            }

            item(key = "calls-title") { SectionTitle("Model calls (${summary.calls.size})") }
            if (summary.calls.isEmpty()) {
                item(key = "calls-empty") { EmptyText("No model calls in this range.") }
            }
            items(
                summary.calls.take(300),
                key = { "${it.at}|${it.signalId}|${it.call.operation}|${it.call.durationMs}" },
            ) { row -> TraceCallLine(row, lookup) }

            item(key = "records-title") { SectionTitle("Processed signals (${summary.records.size})") }
            if (summary.records.isEmpty()) {
                item(key = "records-empty") { EmptyText("No signals were processed in this range.") }
            }
            items(summary.records.take(300), key = { "${it.at}|${it.signalId}" }) { record ->
                TraceRecordLine(record, lookup)
            }

            if (summary.skipped.isNotEmpty()) {
                item(key = "skipped-title") { SectionTitle("Skipped steps") }
                items(summary.skipped.entries.toList(), key = { "skip:${it.key}" }) { (reason, count) ->
                    Text(
                        "$reason — $count signal${if (count == 1) "" else "s"}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                    )
                }
            }
            item(key = "end") { Box(Modifier.height(24.dp)) }
        }
    }
}

/** One sentence saying what answered, or why nothing did. */
@Composable
private fun TraceVerdict(summary: TraceSummary) {
    val text = when {
        summary.calls.isNotEmpty() -> {
            val top = summary.topModel
            if (top == null) {
                "Model calls were recorded, but not which model answered."
            } else {
                "${top.provider} ${top.model} answered ${top.count} of ${summary.calls.size} calls in this range."
            }
        }
        summary.signals > 0 -> {
            val reasons = summary.skipped.entries.joinToString("; ") { "${it.key} (${it.value})" }
            "Signals were processed but no model was contacted." +
                (if (reasons.isBlank()) "" else " Reasons: $reasons")
        }
        else -> "No signals processed in this range."
    }
    Text(
        text,
        style = MaterialTheme.typography.bodyMedium,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
    )
}

/**
 * The extension's stat cards: a number over its label, accent-edged. The
 * extension lays them out in a wrapping row; on a phone two share each line so
 * no card is hidden off the side and the row still fills the width.
 */
@Composable
private fun TraceStats(summary: TraceSummary) {
    val error = MaterialTheme.colorScheme.error
    val green = if (isSystemInDarkTheme()) GREEN_DARK else GREEN
    val cards = listOf(
        Triple("${summary.signals}", "signals processed", null as Color?),
        Triple(
            "${summary.withModel}",
            "used a model",
            if (summary.withModel > 0) green else error,
        ),
        Triple("${summary.withoutModel}", "no model call", null),
        Triple("${summary.calls.size}", "model calls", null),
        Triple("${summary.failedCalls}", "failed calls", if (summary.failedCalls > 0) error else null),
        Triple(if (summary.calls.isEmpty()) "—" else traceMs(summary.averageMs), "avg latency", null),
    )
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        for (line in cards.chunked(2)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((value, label, edge) in line) {
                    StatCard(value, label, Modifier.weight(1f), edge)
                }
            }
        }
    }
}

@Composable
private fun StatCard(
    value: String,
    label: String,
    modifier: Modifier = Modifier,
    edge: Color? = null,
) {
    val accent = edge ?: MaterialTheme.colorScheme.primary
    Row(
        modifier = modifier
            .height(60.dp)
            .background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(6.dp)),
    ) {
        Box(Modifier.width(3.dp).fillMaxHeight().background(accent))
        Column(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp).fillMaxWidth(),
            verticalArrangement = Arrangement.Center,
        ) {
            Text(
                value,
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
            )
            Text(
                label,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

// ── The graph: the same diagram the extension draws with SVG ────────────────

private data class TraceStep(val id: String, val label: String, val x: Float, val op: Boolean)

private val STEPS = listOf(
    TraceStep("signal", "Signal", 80f, false),
    TraceStep("match", "Match", 248f, false),
    TraceStep("classify", "Classify", 416f, true),
    TraceStep("transform", "Transform", 584f, true),
    TraceStep("draft", "Draft", 752f, true),
    TraceStep("link", "Link to goal", 920f, true),
)

// The extension's SVG units, used here as dp: same positions, same box sizes.
private const val STEP_W = 118f
private const val STEP_H = 52f
private const val STEP_Y = 56f
private const val MODEL_Y = 165f
private const val DEST_Y = 302f
private const val DEST_W = 140f
private const val DEST_H = 38f
private const val CENTER = 500f
private const val CURVE = 30f
private const val BUS_Y = 246f
private const val BASE_WIDTH = 1000f
private const val GRAPH_HEIGHT = 340f

@Composable
private fun TraceGraph(summary: TraceSummary) {
    val models = summary.models
    val widths = models.map { modelWidth(it) }
    val modelTotal = widths.sum() + 24f * maxOf(0, models.size - 1)
    var cursor = maxOf(10f, CENTER - modelTotal / 2)
    val modelCenters = models.mapIndexed { index, _ ->
        val w = widths[index]
        val center = cursor + w / 2
        cursor += w + 24f
        center
    }
    val modelsRight = if (models.isEmpty()) CENTER + 90f else modelCenters.last() + widths.last() / 2

    val dests = summary.destinations
    val destTotal = dests.size * (DEST_W + 16f) - 16f
    val spanWidth = maxOf(BASE_WIDTH, modelsRight + 10f)
    val destStart = maxOf(10f, minOf(CENTER - destTotal / 2, spanWidth - 10f - destTotal))
    val destCenters = dests.indices.map { destStart + it * (DEST_W + 16f) + DEST_W / 2 }
    val graphWidth = maxOf(spanWidth, if (dests.isEmpty()) 0f else destCenters.last() + DEST_W / 2 + 10f)

    val accent = MaterialTheme.colorScheme.primary
    val red = MaterialTheme.colorScheme.error
    val border = MaterialTheme.colorScheme.outlineVariant
    val surface = MaterialTheme.colorScheme.surface
    val dark = isSystemInDarkTheme()
    val green = if (dark) GREEN_DARK else GREEN
    val purple = if (dark) PURPLE_DARK else PURPLE
    val density = LocalDensity.current
    val scroll = rememberScrollState()

    // Open on the model column rather than the far left: the diagram is wider
    // than a phone, and "Signal" would otherwise leave the models off-screen.
    var centred by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(scroll.maxValue) {
        if (!centred && scroll.maxValue > 0) {
            val target = with(density) { (CENTER - 205f).dp.roundToPx() }
            scroll.scrollTo(target.coerceIn(0, scroll.maxValue))
            centred = true
        }
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(scroll)
            .padding(vertical = 8.dp),
    ) {
        Box(modifier = Modifier.width(graphWidth.dp).height(GRAPH_HEIGHT.dp)) {
            Canvas(modifier = Modifier.fillMaxSize()) {
                fun px(v: Float) = with(density) { v.dp.toPx() }

                // The pipeline spine, dashed like the extension's.
                val dash = PathEffect.dashPathEffect(floatArrayOf(px(3f), px(5f)))
                for (i in 0 until STEPS.size - 1) {
                    drawLine(
                        color = border,
                        start = Offset(px(STEPS[i].x + STEP_W / 2), px(STEP_Y)),
                        end = Offset(px(STEPS[i + 1].x - STEP_W / 2), px(STEP_Y)),
                        strokeWidth = px(2f),
                        pathEffect = dash,
                    )
                }

                // A step to the model that served it, thicker with more calls.
                for (edge in summary.edges) {
                    val step = STEPS.firstOrNull { it.id == edge.operation }?.x ?: STEPS[4].x
                    val modelKey = edge.modelKey
                    val index = models.indexOfFirst { it.key == modelKey }
                    if (index < 0) continue
                    val modelX = modelCenters[index]
                    val path = Path().apply {
                        moveTo(px(step), px(STEP_Y + STEP_H / 2))
                        cubicTo(
                            px(step), px(STEP_Y + STEP_H / 2 + CURVE),
                            px(modelX), px(MODEL_Y - STEP_H / 2 - CURVE),
                            px(modelX), px(MODEL_Y - STEP_H / 2),
                        )
                    }
                    drawPath(
                        path,
                        color = if (edge.errors > 0) red else accent,
                        style = Stroke(width = px(minOf(8f, 2f + edge.count / 3f))),
                    )
                }
                if (models.isEmpty()) {
                    for (op in STEPS.filter { it.op }) {
                        val path = Path().apply {
                            moveTo(px(op.x), px(STEP_Y + STEP_H / 2))
                            cubicTo(
                                px(op.x), px(STEP_Y + STEP_H / 2 + CURVE),
                                px(CENTER), px(MODEL_Y - STEP_H / 2 - CURVE),
                                px(CENTER), px(MODEL_Y - STEP_H / 2),
                            )
                        }
                        drawPath(path, color = border, style = Stroke(width = px(2f)))
                    }
                }

                // Model(s) down to a shared point, then out to the outcomes.
                if (dests.isNotEmpty()) {
                    val busX = destStart + destTotal / 2
                    val sources = if (models.isEmpty()) listOf(CENTER) else modelCenters
                    for (source in sources) {
                        val path = Path().apply {
                            moveTo(px(source), px(MODEL_Y + STEP_H / 2 + 10f))
                            cubicTo(
                                px(source), px(MODEL_Y + STEP_H / 2 + 35f),
                                px(busX), px(BUS_Y - 25f),
                                px(busX), px(BUS_Y),
                            )
                        }
                        drawPath(path, color = green, style = Stroke(width = px(2f)))
                    }
                    val biggest = dests.maxOf { it.count }.coerceAtLeast(1)
                    dests.forEachIndexed { index, dest ->
                        val x = destCenters[index]
                        val path = Path().apply {
                            moveTo(px(busX), px(BUS_Y))
                            cubicTo(
                                px(busX), px(BUS_Y + 25f),
                                px(x), px(DEST_Y - DEST_H / 2 - 25f),
                                px(x), px(DEST_Y - DEST_H / 2),
                            )
                        }
                        drawPath(
                            path,
                            color = green,
                            style = Stroke(width = px(2f + 8f * dest.count / biggest)),
                        )
                    }
                }
            }

            for (step in STEPS) {
                val stat = summary.ops.firstOrNull { it.operation == step.id }
                val idle = step.op && stat == null
                val stroke = if (stat != null && stat.errors > 0) red else border
                TraceNode(
                    centerX = step.x,
                    centerY = STEP_Y,
                    width = STEP_W,
                    height = STEP_H,
                    stroke = stroke,
                    alpha = if (idle) 0.55f else 1f,
                ) {
                    Text(
                        step.label,
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.Bold,
                        lineHeight = 15.sp,
                        textAlign = TextAlign.Center,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    val sub = when {
                        step.id == "signal" -> "${summary.signals} processed"
                        step.op -> stat?.let { "${it.count} calls · ${traceMs(it.avgMs.toDouble())}" } ?: "no calls"
                        else -> null
                    }
                    if (sub != null) {
                        Text(
                            sub,
                            fontSize = 11.sp,
                            lineHeight = 13.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            textAlign = TextAlign.Center,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }

            if (models.isEmpty()) {
                TraceNode(CENTER, MODEL_Y, 180f, STEP_H, border, alpha = 0.7f) {
                    Text("No model calls", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
                    Text(
                        "in this range",
                        fontSize = 11.sp,
                        lineHeight = 13.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            models.forEachIndexed { index, model ->
                TraceNode(
                    centerX = modelCenters[index],
                    centerY = MODEL_Y,
                    width = widths[index],
                    height = STEP_H + 10f,
                    stroke = if (model.errors > 0) red else purple,
                ) {
                    val lines = modelLines(model)
                    Text(
                        lines[0],
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.Bold,
                        lineHeight = 15.sp,
                        textAlign = TextAlign.Center,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        lines[1],
                        fontSize = 11.sp,
                        lineHeight = 13.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        lines[2],
                        fontSize = 11.sp,
                        lineHeight = 13.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }

            dests.forEachIndexed { index, dest ->
                TraceNode(destCenters[index], DEST_Y, DEST_W, DEST_H, green, surface) {
                    Text(
                        dest.label,
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.Bold,
                        lineHeight = 15.sp,
                        textAlign = TextAlign.Center,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        "${dest.count} signal${if (dest.count == 1) "" else "s"}",
                        fontSize = 11.sp,
                        lineHeight = 13.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                    )
                }
            }
        }
    }
}

@Composable
private fun TraceNode(
    centerX: Float,
    centerY: Float,
    width: Float,
    height: Float,
    stroke: Color,
    background: Color = MaterialTheme.colorScheme.surface,
    alpha: Float = 1f,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        modifier = Modifier
            .offset(x = (centerX - width / 2).dp, y = (centerY - height / 2).dp)
            .size(width.dp, height.dp)
            .alpha(alpha)
            .border(1.5.dp, stroke, RoundedCornerShape(8.dp))
            .background(background, RoundedCornerShape(8.dp))
            .padding(horizontal = 6.dp, vertical = 2.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
        content = content,
    )
}

private fun modelLines(model: TraceModelStat): List<String> = listOf(
    "${model.provider} · ${model.model}",
    "${model.count} calls · avg ${traceMs(model.avgMs.toDouble())}",
    "${model.inputTokens} in / ${model.outputTokens} out tokens",
)

/** The extension grows a model box to fit its longest line, never below 190. */
private fun modelWidth(model: TraceModelStat): Float =
    maxOf(190f, modelLines(model).maxOf { it.length } * 7.4f + 28f)

// ── The tables, as rows a phone can read ────────────────────────────────────

@Composable
private fun TraceCallLine(row: TraceCallRow, lookup: Map<String, SignalRow>) {
    val call = row.call
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            "${stamp(row.at)} · ${call.operation}",
            style = MaterialTheme.typography.labelMedium,
        )
        Text(
            "${call.provider} · ${call.model}",
            style = MaterialTheme.typography.bodySmall,
        )
        Text(
            who(row.signalId, lookup),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            listOf(
                traceMs(call.durationMs),
                "${call.inputTokens ?: "—"} / ${call.outputTokens ?: "—"} tokens",
                if (call.ok) "ok" else "failed: ${(call.error ?: "unknown error").take(120)}",
            ).joinToString(" · "),
            style = MaterialTheme.typography.labelSmall,
            color = if (call.ok) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.error,
        )
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
private fun TraceRecordLine(record: TraceRecord, lookup: Map<String, SignalRow>) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            "${stamp(record.at)} · ${record.adapter} · ${record.disposition}",
            style = MaterialTheme.typography.labelMedium,
        )
        Text(
            who(record.signalId, lookup),
            style = MaterialTheme.typography.bodySmall,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            "Direction ${record.directionId ?: "—"} · matched by ${record.matchedBy ?: "—"}",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(
            "Went to ${record.destinationLabel} · ${record.calls} model call${if (record.calls == 1) "" else "s"} · " +
                (if (record.calls > 0) traceMs(record.modelMs) else "—"),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

/** A call in flight: what it is doing, for how long, and the signal it is on. */
@Composable
private fun TraceRunningLine(call: TraceRunning, now: Long, lookup: Map<String, SignalRow>) {
    val name = call.signalId?.let { id ->
        // The extension says "being processed" rather than "no longer stored" here.
        who(id, lookup).let { if (it == MISSING_SIGNAL) "being processed" else it }
    }
    val seconds = Math.round(call.runningMs(now) / 1_000.0)
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            "${call.operation} · ${call.model} · $seconds s · " +
                (if (call.priority == "interactive") "for you" else "background"),
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
        )
        if (name != null) {
            Text(
                name,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

private const val MISSING_SIGNAL = "(signal no longer stored)"

/** The extension's Signal column: sender — subject, or an honest stand-in. */
private fun who(signalId: String?, lookup: Map<String, SignalRow>): String {
    if (signalId == null) return "—"
    val signal = lookup[signalId] ?: return MISSING_SIGNAL
    return signal.sender + (signal.subject?.let { " — $it" } ?: "")
}
