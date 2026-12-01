package dev.mind.android

import org.json.JSONArray
import org.json.JSONObject

/**
 * Typed views of the server's JSON, one parser per endpoint.
 *
 * Every reader is defensive in the same two ways, because the server and this
 * app ship separately: a field this build does not know is ignored, and a
 * missing optional field becomes null (or an empty list) rather than throwing.
 * Only a missing id, on a row that is useless without one, is skipped.
 *
 * Nothing here logs or stores a payload; the screens decide what to show, and
 * the only payload kept on disk is the queue snapshot the offline view needs.
 */

data class ActionButton(
    val id: String,
    val label: String,
    val kind: String,
    val linkPrefix: String?,
    val confirm: String?,
    val linkAvailable: Boolean,
)

data class QueueItem(
    val id: String,
    val type: String,
    val actionId: String?,
    val signalId: String,
    val thoughtId: String?,
    val goalId: String?,
    val adapter: String,
    val account: String?,
    val sender: String,
    val subject: String?,
    val summary: String,
    val draftPreview: String?,
    /** Fingerprint of the full draft as the queue listed it; sent back with an approval. */
    val draftHash: String?,
    val bucket: String,
    val bucketReason: String?,
    val actBy: String?,
    val receivedAt: String,
    val plannedFor: String?,
    val actions: List<ActionButton>,
)

/** One queue read: the payload for the offline cache, and the items for the screen. */
data class QueueSnapshot(val raw: String, val items: List<QueueItem>)

data class GoalRow(
    val id: String,
    val title: String,
    val body: String,
    val nextAction: String?,
    val reviewAt: String?,
    val escalateBy: String?,
    val parentId: String?,
    val focused: Boolean,
    val resurfaced: List<String>,
    val stale: Boolean,
    val lastActivityAt: String?,
)

data class DigestItemRow(
    val id: String,
    val sender: String,
    val subject: String?,
    val category: String,
    val receivedAt: String,
    val summary: String?,
    val matched: List<String>,
    val muted: Boolean,
)

data class GoalSignalRow(
    val id: String,
    val adapter: String,
    val account: String?,
    val sender: String,
    val subject: String?,
    val summary: String?,
    val receivedAt: String,
    val goalId: String,
    val goalTitle: String,
)

data class TimeSensitiveRow(
    val id: String,
    val kind: String,
    val title: String,
    val spoken: String,
    val at: String?,
)

data class DigestPayload(
    val forYou: List<DigestItemRow>,
    val news: List<DigestItemRow>,
    val adverts: List<DigestItemRow>,
    val total: Int,
    val timeSensitive: List<TimeSensitiveRow>,
    val newSignals: List<GoalSignalRow>,
    val raw: String,
)

data class ResolutionRow(
    val id: String,
    val signalId: String,
    val status: String,
    val sender: String,
    val subject: String?,
    val receivedAt: String?,
    val movedAt: String?,
    val rule: String?,
)

data class SignalRow(
    val id: String,
    val adapter: String,
    val account: String?,
    val sender: String,
    val recipients: List<String>,
    val cc: List<String>,
    val bcc: List<String>,
    val subject: String?,
    val body: String,
    val htmlBody: String?,
    val summary: String?,
    val kind: String,
    val receivedAt: String,
    val disposition: String,
    val directionId: String?,
    val thoughtId: String?,
    val reviewedAt: String?,
    val escalateBy: String?,
)

data class EventRow(val id: String, val at: String, val actor: String, val kind: String, val payload: String) {
    /** A journal note's text, or an empty string for an event that is not one. */
    val noteText: String get() = Payloads.noteText(payload)
}

data class SignalDetail(
    val signal: SignalRow,
    val directionName: String?,
    val thoughtTitle: String?,
    val thoughtState: String?,
    val thoughtNextAction: String?,
    val events: List<EventRow>,
)

data class DirectionRow(
    val id: String,
    val name: String,
    val scopeKind: String,
    val scopeValue: String,
    val posture: String,
    val autonomy: String,
    val confidenceMin: Double,
    val standard: String,
    val matchPrompt: String?,
    val responsePrompt: String?,
    val transformPrompt: String?,
    val enabled: Boolean,
    val signals: Int,
    val absorbed: Int,
    val proposed: Int,
    val discarded: Int,
    val overrideRate: Double?,
) {
    /** The YAML file the loader read this Direction from. */
    val file: String get() = "directions/$id.yaml"
}

data class LearningRow(
    val id: String,
    val path: String,
    val title: String,
    val applies: String,
    val direction: String?,
    val enabled: Boolean,
    val body: String,
    val updatedAt: String?,
)

data class LearningsPayload(
    val dir: String,
    val learnings: List<LearningRow>,
    val problems: List<String>,
)

data class ProposalRow(
    val eventId: String,
    val at: String,
    val status: String,
    val source: String,
    val yamlChange: String?,
    val kind: String,
    val directionId: String?,
    val field: String,
    val rationale: String,
    val currentValue: String,
    val proposedValue: String,
    val evidence: String,
)

data class InsightRow(val at: String, val insight: String, val proposalCount: Int)

data class ReclassificationRow(
    val at: String,
    val signalId: String,
    val fromDirectionId: String?,
    val toDirectionId: String,
    val reason: String?,
)

data class MetricDirection(
    val id: String,
    val name: String,
    val signals: Int,
    val absorbed: Int,
    val absorbRate: Double?,
    val overrides: Int,
    val overrideRate: Double?,
)

data class MetricChannel(val adapter: String, val count: Int)

data class MetricDay(val day: String, val count: Int)

data class MetricsPayload(
    val window: String,
    val signals: Int,
    val thoughts: Int,
    val ratio: Double?,
    val absorbed: Int,
    val absorbRate: Double?,
    val overrideRate: Double?,
    val avgTimeToDecisionMs: Double?,
    val sendsWithoutRevert: Int,
    val byDirection: List<MetricDirection>,
    val byChannel: List<MetricChannel>,
    val dailyVolume: List<MetricDay>,
)

data class CoverageWeek(
    val weekStart: String,
    val signals: Int,
    val absorbed: Int,
    val directions: Int,
    val absorbRate: Double?,
)

class CoverageReport(
    val buckets: List<CoverageWeek>,
    val weeks: Int,
    val target: Double?,
) {
    val latest: CoverageWeek? get() = buckets.lastOrNull()
    val overall: Double? get() {
        val total = buckets.sumOf { it.signals }
        if (total == 0) return null
        return buckets.sumOf { it.absorbed }.toDouble() / total
    }
}

data class ActivityEntry(val path: String, val week: String, val modifiedAt: String?)

data class ActivityPayload(val dir: String, val entries: List<ActivityEntry>)

data class StatusAdapter(val id: String, val account: String?, val canSend: Boolean)

data class StatusPayload(
    val startedAt: String?,
    val version: String?,
    val sendEnabled: Boolean,
    val paused: Boolean,
    val adapters: List<StatusAdapter>,
    val lastSignalAt: String?,
    val signalsToday: Int,
    val thoughtsOpen: Int,
)

data class SendingSwitch(val enabled: Boolean, val locked: Boolean)

data class SendingState(val send: SendingSwitch, val mailboxWrite: SendingSwitch, val acknowledgeTrash: SendingSwitch)

data class AiConfig(
    val provider: String?,
    val classifyModel: String?,
    val draftModel: String?,
    val baseURL: String?,
    val apiKeyConfigured: Boolean,
    val contextTokens: Int?,
)

data class DisplaySettings(
    val showSubject: Boolean,
    val showCc: Boolean,
    val showBcc: Boolean,
    val preferHtmlBody: Boolean,
)

data class QuietConfig(
    val enabled: Boolean,
    val days: List<Int>,
    val startHour: Int,
    val startMinute: Int,
    val endHour: Int,
    val endMinute: Int,
    val allowedNow: Boolean?,
) {
    val window: String get() = "%02d:%02d–%02d:%02d".format(startHour, startMinute, endHour, endMinute)
}

data class FocusSettings(val limit: Int, val staleDays: Int, val deadlineDays: Int)

data class TriageSettings(val filingEnabled: Boolean, val filingConfidence: Double)

data class DigestPrefs(val interests: List<String>, val mute: List<String>)

data class SummaryText(val date: String, val text: String, val absorbedToday: Int)

data class PreviewResult(val sampled: Int, val wouldMatch: Int, val guardsTriggered: Int, val source: String)

data class TraceCall(
    val operation: String,
    val provider: String,
    val model: String,
    val durationMs: Double,
    val ok: Boolean,
    val error: String?,
    val promptChars: Int,
    val responseChars: Int,
    val inputTokens: Int?,
    val outputTokens: Int?,
    val endpoint: String?,
)

data class TraceSignal(
    val at: String,
    val signalId: String?,
    val adapter: String,
    val disposition: String,
    val directionId: String?,
    val matchedBy: String?,
    val modelMs: Double,
    val calls: List<TraceCall>,
    val skipped: List<String>,
)

object Payloads {

    fun queue(raw: String): List<QueueItem> =
        array(raw).objects().mapNotNull { item ->
            val signalId = item.strOrNull("signalId") ?: item.strOrNull("id") ?: return@mapNotNull null
            val timing = item.optJSONObject("timing")
            QueueItem(
                id = item.strOrNull("id") ?: return@mapNotNull null,
                type = item.str("type", "attention"),
                actionId = item.strOrNull("actionId"),
                signalId = signalId,
                thoughtId = item.strOrNull("thoughtId"),
                goalId = item.strOrNull("goalId"),
                adapter = item.str("adapter"),
                account = item.strOrNull("account"),
                sender = item.str("sender"),
                subject = item.strOrNull("subject"),
                summary = item.str("summary"),
                draftPreview = item.strOrNull("draftPreview"),
                draftHash = item.strOrNull("draftHash"),
                bucket = timing?.str("bucket") ?: "",
                bucketReason = timing?.strOrNull("reason"),
                actBy = timing?.strOrNull("actBy"),
                receivedAt = item.str("receivedAt"),
                plannedFor = item.strOrNull("plannedFor"),
                actions = actionButtons(item.optJSONArray("actions")),
            )
        }

    fun goals(raw: String): List<GoalRow> =
        array(raw).objects().mapNotNull { row ->
            GoalRow(
                id = row.strOrNull("id") ?: return@mapNotNull null,
                title = row.str("title"),
                body = row.str("body"),
                nextAction = row.strOrNull("nextAction"),
                reviewAt = row.strOrNull("reviewAt"),
                escalateBy = row.strOrNull("escalateBy"),
                parentId = row.strOrNull("parentId"),
                focused = row.bool("focused"),
                resurfaced = row.optJSONArray("resurfaced")?.strings() ?: emptyList(),
                stale = row.bool("stale"),
                lastActivityAt = row.strOrNull("lastActivityAt"),
            )
        }

    fun digest(raw: String): DigestPayload {
        val body = JSONObject(raw)
        return DigestPayload(
            forYou = digestItems(body.optJSONArray("forYou")),
            news = digestItems(body.optJSONArray("news")),
            adverts = digestItems(body.optJSONArray("adverts")),
            total = body.int("total"),
            timeSensitive = orEmptyArray(body.optJSONArray("timeSensitive")).objects().map { row ->
                TimeSensitiveRow(
                    id = row.str("id"),
                    kind = row.str("kind"),
                    title = row.strOrNull("title") ?: row.str("subject"),
                    spoken = row.str("spoken"),
                    at = row.strOrNull("at") ?: row.strOrNull("dueAt") ?: row.strOrNull("when"),
                )
            },
            newSignals = orEmptyArray(body.optJSONArray("newSignals")).objects().map { row ->
                GoalSignalRow(
                    id = row.str("id"),
                    adapter = row.str("adapter"),
                    account = row.strOrNull("account"),
                    sender = row.str("sender"),
                    subject = row.strOrNull("subject"),
                    summary = row.strOrNull("summary"),
                    receivedAt = row.str("receivedAt"),
                    goalId = row.str("goalId"),
                    goalTitle = row.str("goalTitle"),
                )
            },
            raw = raw,
        )
    }

    private fun digestItems(array: JSONArray?): List<DigestItemRow> =
        orEmptyArray(array).objects().mapNotNull { row ->
            DigestItemRow(
                id = row.strOrNull("id") ?: return@mapNotNull null,
                sender = row.str("sender"),
                subject = row.strOrNull("subject"),
                category = row.str("category"),
                receivedAt = row.str("receivedAt"),
                summary = row.strOrNull("summary"),
                matched = row.optJSONArray("matched")?.strings() ?: emptyList(),
                muted = row.bool("muted"),
            )
        }

    fun resolutions(raw: String): List<ResolutionRow> =
        array(raw).objects().mapNotNull { row ->
            ResolutionRow(
                id = row.strOrNull("id") ?: return@mapNotNull null,
                signalId = row.str("signalId"),
                status = row.str("status"),
                sender = row.str("sender"),
                subject = row.strOrNull("subject"),
                receivedAt = row.strOrNull("receivedAt"),
                movedAt = row.strOrNull("movedAt"),
                rule = row.strOrNull("rule"),
            )
        }

    fun signals(raw: String): List<SignalRow> = array(raw).objects().map { signalRow(it) }

    fun signalDetail(raw: String): SignalDetail {
        val body = JSONObject(raw)
        val signal = body.optJSONObject("signal")
        return SignalDetail(
            signal = signal?.let { signalRow(it) } ?: SignalRow(
                id = "",
                adapter = "",
                account = null,
                sender = "",
                recipients = emptyList(),
                cc = emptyList(),
                bcc = emptyList(),
                subject = null,
                body = "",
                htmlBody = null,
                summary = null,
                kind = "",
                receivedAt = "",
                disposition = "",
                directionId = null,
                thoughtId = null,
                reviewedAt = null,
                escalateBy = null,
            ),
            directionName = body.optJSONObject("direction")?.strOrNull("name"),
            thoughtTitle = body.optJSONObject("thought")?.strOrNull("title"),
            thoughtState = body.optJSONObject("thought")?.strOrNull("state"),
            thoughtNextAction = body.optJSONObject("thought")?.strOrNull("nextAction"),
            events = orEmptyArray(body.optJSONArray("events")).objects().map { eventRow(it) },
        )
    }

    fun socketSignalDetail(raw: String): SignalDetail {
        // GET /queue/:id is the thread view; the phone opens /signals/:id/explain,
        // but a payload without "signal" is still parsed rather than thrown away.
        return signalDetail(raw)
    }

    private fun signalRow(row: JSONObject): SignalRow =
        SignalRow(
            id = row.str("id"),
            adapter = row.str("adapter"),
            account = row.strOrNull("account"),
            sender = row.str("sender"),
            recipients = row.optJSONArray("recipients")?.strings() ?: emptyList(),
            cc = row.optJSONArray("cc")?.strings() ?: emptyList(),
            bcc = row.optJSONArray("bcc")?.strings() ?: emptyList(),
            subject = row.strOrNull("subject"),
            body = row.str("body"),
            htmlBody = row.strOrNull("htmlBody"),
            summary = row.strOrNull("transformedSummary") ?: row.strOrNull("summary"),
            kind = row.str("kind"),
            receivedAt = row.str("receivedAt"),
            disposition = row.str("disposition"),
            directionId = row.strOrNull("directionId"),
            thoughtId = row.strOrNull("thoughtId"),
            reviewedAt = row.strOrNull("reviewedAt"),
            escalateBy = row.strOrNull("escalateBy"),
        )

    fun directions(raw: String): List<DirectionRow> =
        array(raw).objects().mapNotNull { row ->
            DirectionRow(
                id = row.strOrNull("id") ?: return@mapNotNull null,
                name = row.str("name"),
                scopeKind = row.str("scopeKind"),
                scopeValue = row.str("scopeValue"),
                posture = row.str("posture"),
                autonomy = row.str("autonomy"),
                confidenceMin = row.optDouble("confidenceMin", 0.0),
                standard = row.str("standard"),
                matchPrompt = row.strOrNull("matchPrompt"),
                responsePrompt = row.strOrNull("responsePrompt"),
                transformPrompt = row.strOrNull("transformPrompt"),
                enabled = row.bool("enabled"),
                signals = row.int("signals"),
                absorbed = row.int("absorbed"),
                proposed = row.int("proposed"),
                discarded = row.int("discarded"),
                overrideRate = row.doubleOrNull("overrideRate"),
            )
        }

    fun learnings(raw: String): LearningsPayload {
        val body = JSONObject(raw)
        return LearningsPayload(
            dir = body.str("dir"),
            learnings = orEmptyArray(body.optJSONArray("learnings")).objects().mapNotNull { row ->
                LearningRow(
                    id = row.strOrNull("id") ?: return@mapNotNull null,
                    path = row.str("path"),
                    title = row.str("title"),
                    applies = row.str("applies", "both"),
                    direction = row.strOrNull("direction"),
                    enabled = row.optBoolean("enabled", true),
                    body = row.str("body"),
                    updatedAt = row.strOrNull("updatedAt"),
                )
            },
            problems = orEmptyArray(body.optJSONArray("problems")).objects().map { row ->
                if (row.has("path")) "${row.str("path")}: ${row.str("problem")}" else row.toString()
            },
        )
    }

    fun proposals(raw: String): List<ProposalRow> =
        array(raw).objects().mapNotNull { row ->
            val proposal = row.optJSONObject("proposal") ?: JSONObject()
            val evidence = proposal.optJSONObject("evidence")
            ProposalRow(
                eventId = row.strOrNull("eventId") ?: return@mapNotNull null,
                at = row.str("at"),
                status = row.str("status", "pending"),
                source = row.str("source", "loop"),
                yamlChange = row.strOrNull("yamlChange"),
                kind = proposal.str("kind"),
                directionId = proposal.strOrNull("directionId"),
                field = proposal.str("field"),
                rationale = proposal.str("rationale"),
                currentValue = proposal.valueText("currentValue"),
                proposedValue = proposal.valueText("proposedValue"),
                evidence = evidence?.let {
                    "total ${it.int("total")} · discarded ${it.int("discarded")} · sent ${it.int("sent")} · " +
                        "override ${(it.doubleOrNull("overrideRate") ?: 0.0).percent()}"
                } ?: "",
            )
        }

    fun insights(raw: String): List<InsightRow> =
        array(raw).objects().mapNotNull { row ->
            val insight = row.strOrNull("insight") ?: return@mapNotNull null
            InsightRow(at = row.str("at"), insight = insight, proposalCount = row.int("proposalCount"))
        }

    fun reclassifications(events: List<EventRow>): List<ReclassificationRow> =
        events.mapNotNull { event ->
            if (event.kind != "signal.reclassified") return@mapNotNull null
            val payload = runCatching { JSONObject(event.payload) }.getOrNull() ?: return@mapNotNull null
            ReclassificationRow(
                at = event.at,
                signalId = payload.str("signalId"),
                fromDirectionId = payload.strOrNull("fromDirectionId"),
                toDirectionId = payload.str("toDirectionId"),
                reason = payload.strOrNull("reason"),
            )
        }

    fun metrics(raw: String): MetricsPayload {
        val body = JSONObject(raw)
        return MetricsPayload(
            window = body.str("window", "7d"),
            signals = body.int("signals"),
            thoughts = body.int("thoughts"),
            ratio = body.doubleOrNull("ratio"),
            absorbed = body.int("absorbed"),
            absorbRate = body.doubleOrNull("absorbRate"),
            overrideRate = body.doubleOrNull("overrideRate"),
            avgTimeToDecisionMs = body.doubleOrNull("avgTimeToDecisionMs"),
            sendsWithoutRevert = body.int("sendsWithoutRevert"),
            byDirection = orEmptyArray(body.optJSONArray("byDirection")).objects().map { row ->
                MetricDirection(
                    id = row.str("id"),
                    name = row.str("name"),
                    signals = row.int("signals"),
                    absorbed = row.int("absorbed"),
                    absorbRate = row.doubleOrNull("absorbRate"),
                    overrides = row.int("overrides"),
                    overrideRate = row.doubleOrNull("overrideRate"),
                )
            },
            byChannel = orEmptyArray(body.optJSONArray("byChannel")).objects().map { row ->
                MetricChannel(row.str("adapter"), row.int("count"))
            },
            dailyVolume = orEmptyArray(body.optJSONArray("dailyVolume")).objects().map { row ->
                MetricDay(row.str("day"), row.int("count"))
            },
        )
    }

    fun coverage(raw: String): CoverageReport {
        val body = JSONObject(raw)
        val buckets = body.optJSONArray("buckets")?.objects()?.map { row ->
            CoverageWeek(
                weekStart = row.strOrNull("weekStart") ?: row.str("week"),
                signals = row.optInt("signals", row.optInt("total", 0)),
                absorbed = row.optInt("absorbed", 0),
                directions = row.optInt("directions", row.optInt("directionsInForce", 0)),
                absorbRate = row.doubleOrNull("absorbRate"),
            )
        } ?: emptyList()
        return CoverageReport(
            buckets = buckets,
            weeks = body.optInt("weeks", buckets.size),
            target = body.doubleOrNull("target"),
        )
    }

    fun activity(raw: String): ActivityPayload {
        val body = JSONObject(raw)
        return ActivityPayload(
            dir = body.str("dir"),
            entries = orEmptyArray(body.optJSONArray("entries")).objects().map { row ->
                ActivityEntry(
                    path = row.str("path"),
                    week = row.str("week"),
                    modifiedAt = row.strOrNull("modifiedAt"),
                )
            },
        )
    }

    fun events(raw: String): List<EventRow> = array(raw).objects().map { eventRow(it) }

    private fun eventRow(row: JSONObject): EventRow =
        EventRow(
            id = row.str("id"),
            at = row.str("at"),
            actor = row.str("actor"),
            kind = row.str("kind"),
            payload = row.str("payload"),
        )

    fun noteText(payload: String): String =
        runCatching { JSONObject(payload).str("text") }.getOrElse { payload }

    /**
     * Calls with an `ai.call.started` event and no `ai.call.finished` one,
     * newest first. One running for longer than `maxAgeMs` can only have been
     * lost in a restart, so it is left out. Rows that do not parse are skipped.
     */
    fun runningCalls(
        started: List<EventRow>,
        finished: List<EventRow>,
        now: Long,
        maxAgeMs: Long = 15 * 60_000,
    ): List<TraceRunning> {
        val done = finished.mapNotNull { payloadOf(it)?.strOrNull("callId") }.toSet()
        return started.mapNotNull { event ->
            val payload = payloadOf(event) ?: return@mapNotNull null
            val callId = payload.strOrNull("callId") ?: return@mapNotNull null
            if (callId in done) return@mapNotNull null
            val at = runCatching { java.time.Instant.parse(event.at).toEpochMilli() }.getOrNull()
                ?: return@mapNotNull null
            if (now - at > maxAgeMs) return@mapNotNull null
            TraceRunning(
                callId = callId,
                operation = payload.str("operation", "other"),
                provider = payload.str("provider"),
                model = payload.str("model"),
                priority = payload.str("priority", "background"),
                startedAt = event.at,
                startedAtMillis = at,
                signalId = payload.strOrNull("signalId"),
            )
        }.sortedBy { now - it.startedAtMillis }
    }

    private fun payloadOf(event: EventRow): JSONObject? =
        runCatching { JSONObject(event.payload) }.getOrNull()

    fun trace(events: List<EventRow>): List<TraceSignal> =
        events.filter { it.kind == "signal.processed" }.mapNotNull { event ->
            val payload = runCatching { JSONObject(event.payload) }.getOrNull() ?: return@mapNotNull null
            val ai = payload.optJSONObject("ai")
            val calls = orEmptyArray(ai?.optJSONArray("calls") ?: payload.optJSONArray("ai.calls")).objects().map { call ->
                TraceCall(
                    operation = call.str("operation", "other"),
                    provider = call.str("provider", "unknown"),
                    model = call.str("model", "unknown"),
                    durationMs = call.optDouble("durationMs", 0.0),
                    ok = call.optBoolean("ok", true),
                    error = call.strOrNull("error"),
                    promptChars = call.int("promptChars"),
                    responseChars = call.int("responseChars"),
                    inputTokens = call.intOrNull("inputTokens"),
                    outputTokens = call.intOrNull("outputTokens"),
                    endpoint = call.strOrNull("endpoint"),
                )
            }
            val skippedObject = ai?.optJSONObject("skipped") ?: payload.optJSONObject("ai.skipped")
            val skipped = when {
                skippedObject != null -> skippedObject.keys().asSequence().map { key ->
                    val reason = skippedObject.str(key)
                    if (reason.isBlank()) key else "$key: $reason"
                }.toList()
                else -> emptyList()
            }
            TraceSignal(
                at = event.at,
                signalId = payload.strOrNull("signalId"),
                adapter = payload.str("adapter"),
                disposition = payload.str("disposition"),
                directionId = payload.strOrNull("directionId"),
                matchedBy = payload.strOrNull("matchedBy"),
                modelMs = ai?.optDouble("modelMs", 0.0) ?: 0.0,
                calls = calls,
                skipped = skipped,
            )
        }

    fun status(raw: String): StatusPayload {
        val body = JSONObject(raw)
        return StatusPayload(
            startedAt = body.strOrNull("startedAt"),
            version = body.strOrNull("version"),
            sendEnabled = body.bool("sendEnabled"),
            paused = body.bool("paused"),
            adapters = orEmptyArray(body.optJSONArray("adapters")).objects().map { row ->
                StatusAdapter(row.str("id"), row.strOrNull("account"), row.bool("canSend"))
            },
            lastSignalAt = body.strOrNull("lastSignalAt"),
            signalsToday = body.int("signalsToday"),
            thoughtsOpen = body.int("thoughtsOpen"),
        )
    }

    fun sending(raw: String): SendingState {
        val body = JSONObject(raw)
        fun switch(key: String): SendingSwitch {
            val row = body.optJSONObject(key) ?: JSONObject()
            return SendingSwitch(row.optBoolean("enabled", false), row.optBoolean("locked", false))
        }
        return SendingState(switch("send"), switch("mailboxWrite"), switch("acknowledgeTrash"))
    }

    fun aiConfig(raw: String): AiConfig {
        val body = JSONObject(raw)
        return AiConfig(
            provider = body.strOrNull("provider"),
            classifyModel = body.strOrNull("classifyModel"),
            draftModel = body.strOrNull("draftModel"),
            baseURL = body.strOrNull("baseURL"),
            apiKeyConfigured = body.bool("apiKeyConfigured"),
            contextTokens = body.intOrNull("contextTokens"),
        )
    }

    fun display(raw: String): DisplaySettings {
        val body = JSONObject(raw)
        return DisplaySettings(
            showSubject = body.optBoolean("showSubject", true),
            showCc = body.optBoolean("showCc", false),
            showBcc = body.optBoolean("showBcc", false),
            preferHtmlBody = body.optBoolean("preferHtmlBody", false),
        )
    }

    fun notifications(raw: String): QuietConfig {
        val body = JSONObject(raw)
        return QuietConfig(
            enabled = body.bool("enabled"),
            days = body.optJSONArray("days")?.let { array ->
                (0 until array.length()).map { array.optInt(it) }
            } ?: emptyList(),
            startHour = body.optInt("startHour", 0),
            startMinute = body.optInt("startMinute", 0),
            endHour = body.optInt("endHour", 0),
            endMinute = body.optInt("endMinute", 0),
            allowedNow = if (body.has("allowedNow")) body.optBoolean("allowedNow") else null,
        )
    }

    fun focus(raw: String): FocusSettings {
        val body = JSONObject(raw)
        return FocusSettings(
            limit = body.optInt("limit", 3),
            staleDays = body.optInt("staleDays", 30),
            deadlineDays = body.optInt("deadlineDays", 3),
        )
    }

    fun triage(raw: String): TriageSettings {
        val body = JSONObject(raw)
        return TriageSettings(
            filingEnabled = body.bool("filingEnabled"),
            filingConfidence = body.optDouble("filingConfidence", 0.0),
        )
    }

    fun digestPrefs(raw: String): DigestPrefs {
        val body = JSONObject(raw)
        return DigestPrefs(
            interests = body.optJSONArray("interests")?.strings() ?: emptyList(),
            mute = body.optJSONArray("mute")?.strings() ?: emptyList(),
        )
    }

    fun summary(raw: String): SummaryText {
        val body = JSONObject(raw)
        return SummaryText(
            date = body.str("date"),
            text = body.str("text"),
            absorbedToday = body.int("absorbedToday"),
        )
    }

    fun preview(raw: String): PreviewResult {
        val body = JSONObject(raw)
        return PreviewResult(
            sampled = body.int("sampled"),
            wouldMatch = body.int("wouldMatch"),
            guardsTriggered = body.int("guardsTriggered"),
            source = body.str("source", "direction"),
        )
    }

    fun summarizedCount(raw: String): Int = JSONObject(raw).optInt("summarized", 0)

    // ── shared readers ────────────────────────────────────────────────────────

    private fun actionButtons(array: JSONArray?): List<ActionButton> =
        orEmptyArray(array).objects().mapNotNull { row ->
            ActionButton(
                id = row.strOrNull("id") ?: return@mapNotNull null,
                label = row.str("label", row.str("id")),
                kind = row.str("kind", "acknowledge"),
                linkPrefix = row.strOrNull("linkPrefix"),
                confirm = row.strOrNull("confirm"),
                linkAvailable = row.optBoolean("linkAvailable", true),
            )
        }

    private fun array(raw: String): JSONArray = JSONArray(raw)

    private fun orEmptyArray(array: JSONArray?): JSONArray = array ?: JSONArray()

    private fun JSONArray.objects(): List<JSONObject> =
        (0 until length()).mapNotNull { index ->
            if (isNull(index)) null else runCatching { getJSONObject(index) }.getOrNull()
        }

    private fun JSONArray.strings(): List<String> =
        (0 until length()).mapNotNull { index ->
            if (isNull(index)) null else optString(index).ifEmpty { null }
        }

    private fun JSONObject.str(key: String, fallback: String = ""): String =
        if (isNull(key)) fallback else optString(key, fallback)

    private fun JSONObject.strOrNull(key: String): String? {
        if (!has(key) || isNull(key)) return null
        return optString(key, "").ifEmpty { null }
    }

    private fun JSONObject.bool(key: String): Boolean = optBoolean(key, false)

    private fun JSONObject.int(key: String): Int = optInt(key, 0)

    private fun JSONObject.intOrNull(key: String): Int? =
        if (!has(key) || isNull(key)) null else optInt(key)

    private fun JSONObject.doubleOrNull(key: String): Double? {
        if (!has(key) || isNull(key)) return null
        val value = optDouble(key, Double.NaN)
        return if (value.isNaN()) null else value
    }

    private fun JSONObject.valueText(key: String): String {
        if (!has(key) || isNull(key)) return "—"
        val value = opt(key)
        return if (value is Number) {
            val number = value.toDouble()
            if (number in 0.0..1.0) number.percent() else value.toString()
        } else {
            value?.toString() ?: "—"
        }
    }
}

fun Double.percent(): String = "${Math.round(this * 100)}%"