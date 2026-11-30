package dev.mind.android

/**
 * Model Trace aggregation — the phone's copy of the extension's `trace-model.ts`.
 *
 * It reads the `signal.processed` events the pipeline already writes (each
 * carries the model calls and the steps that were skipped, with their reasons)
 * and produces the numbers behind the screen: signals processed, how many used
 * a model, calls per step, per model, the step → model edges and where each
 * signal ended up. Pure, so it is unit-tested without a device or a server.
 *
 * It never sees a prompt or a message body: the events record sizes only.
 */

/** A goal a processed signal is linked to, for naming its destination. */
data class TraceGoal(val id: String, val title: String)

/**
 * A model call asked for and not finished yet. `runningMs` is derived when it is
 * drawn, so the row ticks between reloads.
 */
data class TraceRunning(
    val callId: String,
    val operation: String,
    val provider: String,
    val model: String,
    val priority: String,
    val startedAt: String,
    val startedAtMillis: Long,
    val signalId: String?,
) {
    fun runningMs(now: Long): Long = (now - startedAtMillis).coerceAtLeast(0)
}

/** Where a processed signal ended up. */
data class TraceDestination(
    val key: String,
    val kind: String,
    val label: String,
    val count: Int,
)

/** One processed signal, for the table behind the graph's non-step nodes. */
data class TraceRecord(
    val at: String,
    val signalId: String?,
    val adapter: String,
    val disposition: String,
    val directionId: String?,
    val matchedBy: String?,
    val calls: Int,
    val modelMs: Double,
    val destination: String,
    val destinationLabel: String,
)

/** One model call, with the signal it came from. */
data class TraceCallRow(val at: String, val signalId: String?, val call: TraceCall)

data class TraceOpStat(
    val operation: String,
    val count: Int,
    val errors: Int,
    val avgMs: Int,
    val maxMs: Double,
)

data class TraceModelStat(
    val key: String,
    val provider: String,
    val model: String,
    val endpoint: String?,
    val count: Int,
    val errors: Int,
    val avgMs: Int,
    val inputTokens: Int,
    val outputTokens: Int,
)

data class TraceEdgeStat(
    val operation: String,
    val modelKey: String,
    val count: Int,
    val errors: Int,
    val avgMs: Int,
)

data class TraceSummary(
    /** Newest first. */
    val records: List<TraceRecord>,
    /** Biggest first. */
    val destinations: List<TraceDestination>,
    val signals: Int,
    val withModel: Int,
    val withoutModel: Int,
    /** "step: reason" to the number of signals. */
    val skipped: Map<String, Int>,
    /** Newest first. */
    val calls: List<TraceCallRow>,
    val ops: List<TraceOpStat>,
    val models: List<TraceModelStat>,
    val edges: List<TraceEdgeStat>,
) {
    val failedCalls: Int get() = calls.count { !it.call.ok }

    val averageMs: Double
        get() = if (calls.isEmpty()) 0.0 else calls.sumOf { it.call.durationMs } / calls.size

    /** The model that answered the most calls, for the one-line verdict. */
    val topModel: TraceModelStat? get() = models.maxByOrNull { it.count }
}

/** The same outcome buckets the extension uses, with a linked goal named by its title. */
fun traceDestination(disposition: String, goal: TraceGoal? = null): TraceDestination = when {
    goal != null -> TraceDestination("goal:${goal.id}", "goal", "Goal · ${goal.title}", 0)
    disposition == "absorbed" -> TraceDestination("absorbed", "absorbed", "Absorbed", 0)
    disposition == "filed" -> TraceDestination("filed", "filed", "Filed", 0)
    disposition == "promoted" || disposition == "escalated" ->
        TraceDestination("queue", "queue", "Queue", 0)
    else -> TraceDestination("other:${disposition}", "other", disposition.ifBlank { "unknown" }, 0)
}

/**
 * The goal each stored signal is linked to now, keyed by signal id, the way the
 * extension builds `goalLinks`: a signal whose goal has been deleted, or that is
 * no longer stored, is left out.
 */
fun traceGoalLinks(signals: Map<String, SignalRow>, goals: List<GoalRow>): Map<String, TraceGoal> {
    val byId = goals.associateBy { it.id }
    val links = mutableMapOf<String, TraceGoal>()
    for ((signalId, signal) in signals) {
        val goal = signal.thoughtId?.let { byId[it] } ?: continue
        links[signalId] = TraceGoal(goal.id, goal.title)
    }
    return links
}

fun traceModelKey(call: TraceCall): String = "${call.provider}|${call.model}|${call.endpoint ?: ""}"

/** The extension's `fmtMs`: milliseconds under a second, then one decimal of seconds. */
fun traceMs(ms: Double): String =
    if (ms >= 1_000) String.format(java.util.Locale.US, "%.1f s", ms / 1_000) else "${Math.round(ms)} ms"

fun traceSummary(
    signals: List<TraceSignal>,
    goalLinks: Map<String, TraceGoal> = emptyMap(),
): TraceSummary {
    val calls = mutableListOf<TraceCallRow>()
    val records = mutableListOf<TraceRecord>()
    val skipped = LinkedHashMap<String, Int>()
    val destinations = LinkedHashMap<String, TraceDestination>()
    var withModel = 0

    for (signal in signals) {
        val goal = signal.signalId?.let { goalLinks[it] }
        val dest = traceDestination(signal.disposition, goal)
        val seen = destinations[dest.key]
        destinations[dest.key] =
            if (seen == null) dest.copy(count = 1) else seen.copy(count = seen.count + 1)

        if (signal.calls.isNotEmpty()) withModel++
        records += TraceRecord(
            at = signal.at,
            signalId = signal.signalId,
            adapter = signal.adapter,
            disposition = signal.disposition,
            directionId = signal.directionId,
            matchedBy = signal.matchedBy,
            calls = signal.calls.size,
            modelMs = signal.modelMs,
            destination = dest.key,
            destinationLabel = dest.label,
        )
        for (call in signal.calls) calls += TraceCallRow(signal.at, signal.signalId, call)
        for (reason in signal.skipped) skipped[reason] = (skipped[reason] ?: 0) + 1
    }

    val opAcc = LinkedHashMap<String, Acc>()
    val modelAcc = LinkedHashMap<String, ModelAcc>()
    val edgeAcc = LinkedHashMap<String, EdgeAcc>()

    for (row in calls) {
        val call = row.call
        val op = opAcc.getOrPut(call.operation) { Acc() }
        op.add(call)
        val key = traceModelKey(call)
        val model = modelAcc.getOrPut(key) {
            ModelAcc(key, call.provider, call.model, call.endpoint)
        }
        model.add(call)
        edgeAcc.getOrPut("${call.operation}>$key") { EdgeAcc(call.operation, key) }.add(call)
    }

    val ops = opAcc.map { (operation, acc) ->
        TraceOpStat(operation, acc.count, acc.errors, acc.avg(), acc.maxMs)
    }
    val models = modelAcc.values.map { acc ->
        TraceModelStat(
            key = acc.key,
            provider = acc.provider,
            model = acc.model,
            endpoint = acc.endpoint,
            count = acc.count,
            errors = acc.errors,
            avgMs = acc.avg(),
            inputTokens = acc.inputTokens,
            outputTokens = acc.outputTokens,
        )
    }
    val edges = edgeAcc.values.map { acc ->
        TraceEdgeStat(acc.operation, acc.modelKey, acc.count, acc.errors, acc.avg())
    }

    return TraceSummary(
        records = records.sortedByDescending { it.at },
        // Non-goal outcomes first, then goals, biggest first — the extension's order.
        destinations = destinations.values.sortedWith(
            compareBy<TraceDestination> { it.kind == "goal" }
                .thenByDescending { it.count }
                .thenBy { it.label },
        ),
        signals = signals.size,
        withModel = withModel,
        withoutModel = signals.size - withModel,
        skipped = skipped,
        calls = calls.sortedByDescending { it.at },
        ops = ops,
        models = models,
        edges = edges,
    )
}

private open class Acc {
    var count = 0
    var errors = 0
    var totalMs = 0.0
    var maxMs = 0.0

    open fun add(call: TraceCall) {
        count++
        if (!call.ok) errors++
        totalMs += call.durationMs
        maxMs = maxOf(maxMs, call.durationMs)
    }

    fun avg(): Int = if (count == 0) 0 else Math.round(totalMs / count).toInt()
}

private class ModelAcc(
    val key: String,
    val provider: String,
    val model: String,
    val endpoint: String?,
) : Acc() {
    var inputTokens = 0
    var outputTokens = 0

    override fun add(call: TraceCall) {
        super.add(call)
        inputTokens += call.inputTokens ?: 0
        outputTokens += call.outputTokens ?: 0
    }
}

private class EdgeAcc(val operation: String, val modelKey: String) : Acc()
