package dev.mind.android

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

data class PairResult(val token: String, val name: String, val scopes: Set<String>)

/** A refusal from the server, carrying the status so the caller can tell 401 from 403. */
class MindException(val status: Int, override val message: String) : Exception(message) {
    /**
     * A revoked or unknown token. Retrying cannot help, so the app forgets the
     * session and pairs again instead of showing the same refusal on every tap.
     */
    val unauthorized: Boolean get() = status == 401

    /** No request reached the server; nothing was written and nothing is queued. */
    val offline: Boolean get() = status == 0
}

/**
 * What to tell the operator about a failed request.
 *
 * The server's error body is `{ error, code }` and its `error` text is written
 * for a person, so it is used as-is: that is how the phone says the same thing
 * the editor would ("device 'Pixel' does not have the 'send' permission"). A
 * body that is not that shape is never echoed — it could be a proxy's HTML page —
 * and neither is the token, which is not in it to begin with.
 */
object ServerErrors {
    /** Shown for a 401; the server sends no detail there, by design. */
    const val PAIR_AGAIN =
        "This phone is no longer paired with the server. Pair it again in VS Code → mind → Devices."

    /** Shown when no request reached the server. Writes are refused, never queued. */
    const val OFFLINE = "The server can't be reached. Nothing was sent or saved."

    fun forStatus(status: Int, body: String): MindException =
        when (status) {
            401 -> MindException(status, PAIR_AGAIN)
            403 -> MindException(status, serverMessage(body) ?: "The server refused this request (403).")
            else -> MindException(status, serverMessage(body) ?: "The server answered $status.")
        }

    private fun serverMessage(body: String): String? =
        try {
            JSONObject(body).optString("error", "").trim().ifEmpty { null }
        } catch (_: Exception) {
            null
        }
}

/**
 * The paired client's HTTP surface.
 *
 * Every endpoint the VS Code extension uses while talking to the server is
 * here, returning a typed value parsed by [Payloads]. The scopes are enforced by
 * the server on each route; this class only uses the token it was given.
 *
 * All calls go through [request], which turns a 401 into [MindException.unauthorized]
 * and a dead socket into [MindException.offline]. Nothing is retried behind the
 * operator's back, and a failed write is never queued.
 */
class MindClient(private val baseUrl: String, private val token: String) {

    // ── Queue and goals ───────────────────────────────────────────────────────

    suspend fun queue(): QueueSnapshot {
        val raw = request("GET", "/queue")
        return QueueSnapshot(raw = raw, items = Payloads.queue(raw))
    }

    suspend fun goals(): List<GoalRow> = Payloads.goals(request("GET", "/goals"))

    suspend fun createGoal(title: String, body: String = ""): String {
        val payload = JSONObject()
            .put("title", title)
            .put("body", body)
            .put("directionId", JSONObject.NULL)
            .put("state", "goal")
            .put("parentId", JSONObject.NULL)
            .toString()
        return JSONObject(request("POST", "/thoughts", payload)).optString("id")
    }

    suspend fun capture(title: String, body: String) {
        val payload = JSONObject()
            .put("title", title)
            .put("body", body)
            .put("directionId", JSONObject.NULL)
            .toString()
        request("POST", "/thoughts", payload)
    }

    suspend fun patchThought(id: String, changes: JSONObject) {
        request("PATCH", "/thoughts/${encode(id)}", changes.toString())
    }

    suspend fun setFocused(goalId: String, focused: Boolean) {
        if (focused) {
            request("POST", "/goals/${encode(goalId)}/focus")
        } else {
            request("DELETE", "/goals/${encode(goalId)}/focus")
        }
    }

    suspend fun finishGoal(goalId: String, subGoalsDone: Boolean) {
        val body = JSONObject().put("subGoals", if (subGoalsDone) "done" else "parent").toString()
        request("POST", "/goals/${encode(goalId)}/done", body)
    }

    suspend fun deleteGoal(goalId: String) {
        request("DELETE", "/goals/${encode(goalId)}")
    }

    suspend fun pruneGoal(goalId: String, choice: String) {
        request("POST", "/goals/${encode(goalId)}/prune", JSONObject().put("choice", choice).toString())
    }

    suspend fun summary(): SummaryText = Payloads.summary(request("GET", "/summary"))

    // ── Digest and resolutions ────────────────────────────────────────────────

    suspend fun digest(range: String = "all"): DigestPayload =
        Payloads.digest(request("GET", "/digest?range=${encode(range)}"))

    suspend fun dismissDigest(ids: List<String>) {
        request("POST", "/digest/dismiss", JSONObject().put("ids", ids.toJsonArray()).toString())
    }

    /** Marks the named items read; an empty list marks every unread filed item. */
    suspend fun readDigest(ids: List<String>) {
        val body = JSONObject()
        if (ids.isNotEmpty()) body.put("ids", ids.toJsonArray())
        request("POST", "/digest/read", body.toString())
    }

    suspend fun unfile(signalId: String) {
        request("POST", "/digest/${encode(signalId)}/unfile")
    }

    suspend fun summarizeDigest(ids: List<String> = emptyList()): Int {
        val body = JSONObject()
        if (ids.isNotEmpty()) body.put("ids", ids.toJsonArray())
        return Payloads.summarizedCount(request("POST", "/digest/summarize", body.toString()))
    }

    suspend fun resolutions(): List<ResolutionRow> = Payloads.resolutions(request("GET", "/resolutions"))

    suspend fun resolution(id: String, action: String) {
        request("POST", "/resolutions/${encode(id)}/${encode(action)}")
    }

    // ── Signals ───────────────────────────────────────────────────────────────

    suspend fun signals(
        range: String = "today",
        directionId: String? = null,
        thoughtId: String? = null,
    ): List<SignalRow> {
        val query = buildList {
            add("range=${encode(range)}")
            directionId?.let { add("directionId=${encode(it)}") }
            thoughtId?.let { add("thoughtId=${encode(it)}") }
        }.joinToString("&")
        return Payloads.signals(request("GET", "/signals?$query"))
    }

    suspend fun signal(signalId: String): SignalDetail =
        Payloads.signalDetail(request("GET", "/signals/${encode(signalId)}/explain"))

    suspend fun acknowledge(signalId: String) {
        request("POST", "/signals/${encode(signalId)}/acknowledge")
    }

    /** The same write the Queue's Acknowledge made before one-step acknowledge existed. */
    suspend fun markReviewed(signalId: String) {
        request("PUT", "/signals/${encode(signalId)}/reviewed")
    }

    suspend fun clearReviewed(signalId: String) {
        request("DELETE", "/signals/${encode(signalId)}/reviewed")
    }

    suspend fun undoSignal(signalId: String) {
        request("POST", "/signals/${encode(signalId)}/undo")
    }

    suspend fun reclassify(signalId: String, directionId: String, reason: String? = null) {
        val body = JSONObject().put("directionId", directionId)
        if (!reason.isNullOrBlank()) body.put("reason", reason)
        request("PATCH", "/signals/${encode(signalId)}", body.toString())
    }

    suspend fun linkSignal(signalId: String, goalId: String) {
        request(
            "PUT",
            "/signals/${encode(signalId)}/thought",
            JSONObject().put("thoughtId", goalId).toString(),
        )
    }

    suspend fun linkSignalToNewThought(signalId: String, title: String) {
        request(
            "PUT",
            "/signals/${encode(signalId)}/thought",
            JSONObject().put("title", title).toString(),
        )
    }

    suspend fun unlinkSignal(signalId: String) {
        request("DELETE", "/signals/${encode(signalId)}/thought")
    }

    // ── Drafts ────────────────────────────────────────────────────────────────

    /**
     * Approves the draft the queue listed. The fingerprint ties the approval to that text, so a
     * draft edited in the editor since then is refused and has to be approved again.
     */
    suspend fun approve(actionId: String, draftHash: String?) {
        request("POST", "/actions/${encode(actionId)}/send", approvalBody(draftHash))
    }

    suspend fun discard(actionId: String) {
        request("POST", "/actions/${encode(actionId)}/discard")
    }

    // ── Directions ────────────────────────────────────────────────────────────

    suspend fun directions(): List<DirectionRow> = Payloads.directions(request("GET", "/directions"))

    suspend fun updateDirection(id: String, changes: JSONObject) {
        request("PUT", "/directions/${encode(id)}", changes.toString())
    }

    suspend fun createDirection(id: String, config: JSONObject) {
        val body = JSONObject().put("id", id).put("config", config).toString()
        request("POST", "/directions", body)
    }

    suspend fun deleteDirection(id: String) {
        request("DELETE", "/directions/${encode(id)}")
    }

    suspend fun previewDirection(id: String, classify: Boolean = false): PreviewResult {
        val body = JSONObject()
            .put("directionId", id)
            .put("limit", 50)
            .put("classify", classify)
            .toString()
        return Payloads.preview(request("POST", "/directions/preview", body))
    }

    // ── Learnings ─────────────────────────────────────────────────────────────

    suspend fun learnings(): LearningsPayload = Payloads.learnings(request("GET", "/learnings"))

    suspend fun proposals(status: String? = null): List<ProposalRow> {
        val query = if (status != null) "?status=${encode(status)}" else ""
        return Payloads.proposals(request("GET", "/proposals$query"))
    }

    suspend fun insights(): List<InsightRow> = Payloads.insights(request("GET", "/proposals/insights"))

    // ── Analytics, Activity, Events ───────────────────────────────────────────

    suspend fun metrics(window: String = "7d"): MetricsPayload =
        Payloads.metrics(request("GET", "/metrics?window=${encode(window)}"))

    suspend fun coverage(weeks: Int = 12): CoverageReport =
        Payloads.coverage(request("GET", "/metrics/coverage?weeks=$weeks"))

    suspend fun activity(): ActivityPayload = Payloads.activity(request("GET", "/activity"))

    suspend fun events(
        kind: String? = null,
        range: String? = null,
        exclude: String? = null,
        limit: Int = 200,
    ): List<EventRow> {
        val query = buildList {
            kind?.let { add("kind=${encode(it)}") }
            range?.let { add("range=${encode(it)}") }
            exclude?.let { add("exclude=${encode(it)}") }
            add("limit=$limit")
        }.joinToString("&")
        return Payloads.events(request("GET", "/events?$query"))
    }

    suspend fun addNote(text: String) {
        request("POST", "/events/notes", JSONObject().put("text", text).toString())
    }

    // ── Settings ──────────────────────────────────────────────────────────────

    /** The server's last-written status payload, or null when it has not written one. */
    suspend fun status(): StatusPayload? =
        try {
            Payloads.status(request("GET", "/admin/status"))
        } catch (error: MindException) {
            if (error.status == 503) null else throw error
        }

    suspend fun sending(): SendingState = Payloads.sending(request("GET", "/admin/sending"))

    suspend fun aiConfig(): AiConfig = Payloads.aiConfig(request("GET", "/admin/ai-config"))

    suspend fun display(): DisplaySettings = Payloads.display(request("GET", "/admin/display"))

    suspend fun saveDisplay(settings: DisplaySettings) {
        val body = JSONObject()
            .put("showSubject", settings.showSubject)
            .put("showCc", settings.showCc)
            .put("showBcc", settings.showBcc)
            .put("preferHtmlBody", settings.preferHtmlBody)
            .toString()
        request("PUT", "/admin/display", body)
    }

    suspend fun notifications(): QuietConfig = Payloads.notifications(request("GET", "/admin/notifications"))

    /** The window is edited whole, as the server validates it. */
    suspend fun saveNotifications(config: QuietConfig) {
        val body = JSONObject()
            .put("enabled", config.enabled)
            .put("days", config.days.toJsonArray())
            .put("startHour", config.startHour)
            .put("startMinute", config.startMinute)
            .put("endHour", config.endHour)
            .put("endMinute", config.endMinute)
            .toString()
        request("PUT", "/admin/notifications", body)
    }

    suspend fun focusSettings(): FocusSettings = Payloads.focus(request("GET", "/admin/focus"))

    suspend fun triageSettings(): TriageSettings = Payloads.triage(request("GET", "/admin/triage"))

    suspend fun digestPrefs(): DigestPrefs = Payloads.digestPrefs(request("GET", "/admin/digest"))

    // ── Live updates ──────────────────────────────────────────────────────────

    /**
     * Reads `/stream/events?kindsOnly=1` until the connection closes or the
     * coroutine is cancelled, calling [onEvent] for each audit frame. The caller
     * owns the connection's lifetime; a failure just returns, leaving the
     * bounded refresh interval as the fallback.
     */
    suspend fun streamEvents(onEvent: () -> Unit) = withContext(Dispatchers.IO) {
        val connection = open("GET", "/stream/events?kindsOnly=1", null, readTimeout = 0)
        try {
            val status = connection.responseCode
            if (status !in 200..299) return@withContext
            connection.inputStream.bufferedReader().useLines { lines ->
                for (line in lines) {
                    if (line.startsWith("data:")) onEvent()
                }
            }
        } catch (_: IOException) {
            // Offline, or the stream ended. The refresh interval still runs.
        } finally {
            connection.disconnect()
        }
    }

    // ── HTTP ──────────────────────────────────────────────────────────────────

    private suspend fun request(method: String, path: String, body: String? = null): String =
        withContext(Dispatchers.IO) {
            val connection = open(method, path, body)
            try {
                if (body != null) {
                    connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                }
                val status = connection.responseCode
                val stream = if (status in 200..299) connection.inputStream else connection.errorStream
                val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
                if (status !in 200..299) throw ServerErrors.forStatus(status, text)
                text
            } catch (error: IOException) {
                throw MindException(0, ServerErrors.OFFLINE)
            } finally {
                connection.disconnect()
            }
        }

    private fun open(
        method: String,
        path: String,
        body: String?,
        readTimeout: Int = 20_000,
    ): HttpURLConnection =
        (URL("$baseUrl$path").openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 10_000
            this.readTimeout = readTimeout
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
        }

    companion object {
        fun parseQueue(json: String): List<QueueItem> = Payloads.queue(json)

        /** The approval request body: the draft's fingerprint when the queue gave one. */
        fun approvalBody(draftHash: String?): String {
            val body = JSONObject()
            if (draftHash != null) body.put("bodyHash", draftHash)
            return body.toString()
        }

        private fun encode(segment: String): String = URLEncoder.encode(segment, "UTF-8")
    }
}

private fun encode(segment: String): String = URLEncoder.encode(segment, "UTF-8")

private fun Iterable<*>.toJsonArray(): org.json.JSONArray {
    val array = org.json.JSONArray()
    forEach { array.put(it) }
    return array
}

/** Pairing is the only call that does not have a token yet. */
object Minds {
    suspend fun pair(baseUrl: String, code: String): PairResult =
        withContext(Dispatchers.IO) {
            val connection = (URL("$baseUrl/devices/pair").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 10_000
                readTimeout = 20_000
                doOutput = true
                setRequestProperty("Accept", "application/json")
                setRequestProperty("Content-Type", "application/json")
            }
            try {
                // The name was chosen in the editor next to the permissions;
                // sending one here would silently rename the device.
                val payload = JSONObject().put("code", code).toString()
                connection.outputStream.use { it.write(payload.toByteArray(Charsets.UTF_8)) }

                val status = connection.responseCode
                val stream = if (status in 200..299) connection.inputStream else connection.errorStream
                val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
                if (status !in 200..299) throw ServerErrors.forStatus(status, text)

                parsePair(text)
            } catch (error: IOException) {
                throw MindException(0, ServerErrors.OFFLINE)
            } finally {
                connection.disconnect()
            }
        }

    /** The pairing response: the device's own token, the name the editor chose, and its scopes. */
    fun parsePair(json: String): PairResult {
        val body = JSONObject(json)
        val scopes = body.optJSONArray("scopes")?.let { array ->
            (0 until array.length())
                .map { index -> array.optString(index) }
                .filter { value -> value.isNotEmpty() }
                .toSet()
        } ?: emptySet()
        return PairResult(
            token = body.getString("token"),
            name = body.optString("name", "My Android phone"),
            scopes = scopes,
        )
    }
}