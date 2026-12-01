package dev.mind.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TraceTest {

    private fun call(
        operation: String,
        ms: Double,
        ok: Boolean = true,
        model: String = "qwen3:8b",
        input: Int? = 700,
        output: Int? = 200,
    ) = TraceCall(
        operation = operation,
        provider = "ollama",
        model = model,
        durationMs = ms,
        ok = ok,
        error = if (ok) null else "HTTP 500",
        promptChars = 3200,
        responseChars = 240,
        inputTokens = input,
        outputTokens = output,
        endpoint = "http://localhost:11434/v1",
    )

    private fun signal(
        at: String,
        id: String,
        disposition: String,
        calls: List<TraceCall> = emptyList(),
        skipped: List<String> = emptyList(),
        matchedBy: String? = "interest",
    ) = TraceSignal(
        at = at,
        signalId = id,
        adapter = "demo-email",
        disposition = disposition,
        directionId = "work/ada",
        matchedBy = matchedBy,
        modelMs = calls.sumOf { it.durationMs },
        calls = calls,
        skipped = skipped,
    )

    @Test
    fun `groups calls by step, model and edge`() {
        val summary = traceSummary(
            listOf(
                signal(
                    "2026-11-30T08:00:00.000Z",
                    "s1",
                    "promoted",
                    calls = listOf(call("classify", 120.0), call("draft", 1_800.0)),
                ),
                signal(
                    "2026-11-30T09:00:00.000Z",
                    "s2",
                    "absorbed",
                    calls = listOf(call("classify", 200.0, ok = false)),
                ),
            ),
        )

        assertEquals(2, summary.signals)
        assertEquals(2, summary.withModel)
        assertEquals(0, summary.withoutModel)
        assertEquals(3, summary.calls.size)
        assertEquals(1, summary.failedCalls)

        val classify = summary.ops.first { it.operation == "classify" }
        assertEquals(2, classify.count)
        assertEquals(1, classify.errors)
        assertEquals(160, classify.avgMs)
        assertEquals(200.0, classify.maxMs, 0.0)

        val model = summary.models.single()
        assertEquals("ollama", model.provider)
        assertEquals(3, model.count)
        assertEquals(1, model.errors)
        assertEquals(707, model.avgMs)
        assertEquals(2_100, model.inputTokens)
        assertEquals(600, model.outputTokens)

        assertEquals(2, summary.edges.first { it.operation == "classify" }.count)
        assertEquals(1, summary.edges.first { it.operation == "draft" }.count)

        // The verdict line names the model that answered the most calls.
        assertEquals("qwen3:8b", summary.topModel?.model)
    }

    @Test
    fun `counts destinations and skipped steps`() {
        val summary = traceSummary(
            listOf(
                signal("2026-11-30T08:00:00.000Z", "s1", "filed", skipped = listOf("draft: autonomy observe")),
                signal("2026-11-30T09:00:00.000Z", "s2", "escalated", skipped = listOf("draft: autonomy observe")),
                signal("2026-11-30T10:00:00.000Z", "s3", "muted"),
            ),
        )

        assertEquals(0, summary.withModel)
        assertEquals(3, summary.withoutModel)
        assertEquals(listOf("Filed", "Queue", "muted"), summary.destinations.map { it.label }.sorted())
        assertEquals(2, summary.skipped["draft: autonomy observe"])
    }

    @Test
    fun `a signal linked to a goal lands on it, named`() {
        val summary = traceSummary(
            listOf(
                signal("2026-11-30T08:00:00.000Z", "s1", "promoted"),
                signal("2026-11-30T09:00:00.000Z", "s2", "filed"),
                signal("2026-11-30T10:00:00.000Z", "s3", "promoted"),
                signal("2026-11-30T11:00:00.000Z", "s4", "promoted"),
            ),
            mapOf(
                "s1" to TraceGoal("g1", "Ship the release"),
                "s3" to TraceGoal("g1", "Ship the release"),
                "s4" to TraceGoal("g2", "Book the venue"),
            ),
        )

        // Outcomes stay first, then goals: biggest first, then by name.
        assertEquals(
            listOf("Filed", "Goal · Ship the release", "Goal · Book the venue"),
            summary.destinations.map { it.label },
        )
        val goal = summary.destinations[1]
        assertEquals("goal:g1", goal.key)
        assertEquals("goal", goal.kind)
        assertEquals(2, goal.count)
        assertEquals("Goal · Ship the release", summary.records.first { it.signalId == "s1" }.destinationLabel)
    }

    @Test
    fun `goal links only follow stored signals whose goal still exists`() {
        fun row(id: String, thoughtId: String?) = SignalRow(
            id = id,
            adapter = "demo-email",
            account = null,
            sender = "ada@example.test",
            recipients = emptyList(),
            cc = emptyList(),
            bcc = emptyList(),
            subject = null,
            body = "",
            htmlBody = null,
            summary = null,
            kind = "message",
            receivedAt = "2026-11-30T08:00:00.000Z",
            disposition = "",
            directionId = null,
            thoughtId = thoughtId,
            reviewedAt = null,
            escalateBy = null,
        )
        fun goal(id: String, title: String) = GoalRow(
            id = id,
            title = title,
            body = "",
            nextAction = null,
            reviewAt = null,
            escalateBy = null,
            parentId = null,
            focused = false,
            resurfaced = emptyList(),
            stale = false,
            lastActivityAt = null,
        )

        val links = traceGoalLinks(
            mapOf(
                "s1" to row("s1", "g1"),
                "s2" to row("s2", "gone"),
                "s3" to row("s3", null),
            ),
            listOf(goal("g1", "Ship the release")),
        )

        assertEquals(mapOf("s1" to TraceGoal("g1", "Ship the release")), links)
    }

    @Test
    fun `records and calls are newest first`() {
        val summary = traceSummary(
            listOf(
                signal("2026-11-30T08:00:00.000Z", "old", "absorbed", calls = listOf(call("classify", 100.0))),
                signal("2026-11-30T09:00:00.000Z", "new", "absorbed", calls = listOf(call("draft", 100.0))),
            ),
        )

        assertEquals(listOf("new", "old"), summary.records.map { it.signalId })
        assertEquals(listOf("new", "old"), summary.calls.map { it.signalId })
    }

    @Test
    fun `an empty trace has no verdict model and no average`() {
        val summary = traceSummary(emptyList())

        assertEquals(0, summary.signals)
        assertEquals(0.0, summary.averageMs, 0.0)
        assertNull(summary.topModel)
        assertTrue(summary.destinations.isEmpty())
        assertTrue(summary.skipped.isEmpty())
    }

    @Test
    fun `durations read the way the extension prints them`() {
        assertEquals("0 ms", traceMs(0.0))
        assertEquals("999 ms", traceMs(999.0))
        assertEquals("1.0 s", traceMs(1_000.0))
        assertEquals("1.5 s", traceMs(1_500.0))
    }

    @Test
    fun `a running call measures from when it was asked for`() {
        val running = TraceRunning(
            callId = "c1",
            operation = "draft",
            provider = "ollama",
            model = "qwen3:8b",
            priority = "interactive",
            startedAt = "2026-11-30T10:00:00.000Z",
            startedAtMillis = 1_000_000,
            signalId = "s1",
        )

        assertEquals(7_500, running.runningMs(1_007_500))
        // A clock that went backwards reads as zero, never as negative.
        assertEquals(0, running.runningMs(999_000))
    }

    @Test
    fun `a signal without a model call still records where it went`() {
        val summary = traceSummary(
            listOf(signal("2026-11-30T08:00:00.000Z", "s1", "filed", matchedBy = null)),
        )

        val record = summary.records.single()
        assertEquals(0, record.calls)
        assertNull(record.matchedBy)
        assertEquals("Filed", record.destinationLabel)
        assertEquals(0.0, record.modelMs, 0.0)
    }
}
