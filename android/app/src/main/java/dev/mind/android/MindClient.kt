package dev.mind.android

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** The pieces of a queue item this client shows. The server owns the rest. */
data class QueueItem(
    val id: String,
    val type: String,
    val actionId: String?,
    val signalId: String,
    val sender: String,
    val summary: String,
    val draftPreview: String?,
    /** Fingerprint of the full draft as the queue listed it; sent back with an approval. */
    val draftHash: String?,
    val bucket: String,
)

/** One queue read: the payload for the offline cache, and the items for the screen. */
data class QueueSnapshot(val raw: String, val items: List<QueueItem>)

data class PairResult(val token: String, val name: String, val scopes: Set<String>)

/** A refusal from the server, carrying the status so the caller can tell 401 from 403. */
class MindException(val status: Int, override val message: String) : Exception(message) {
    /**
     * A revoked or unknown token. Retrying cannot help, so the app forgets the
     * session and pairs again instead of showing the same refusal on every tap.
     */
    val unauthorized: Boolean get() = status == 401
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
 * `read` covers the queue, `capture` covers a thought and acknowledging a
 * signal, and `send` is needed to approve or discard a draft. The server
 * enforces those scopes; this class just uses the token it was given. Every
 * endpoint returns a typed value, so a payload change is caught by a unit test
 * rather than by a phone showing blank rows.
 */
class MindClient(private val baseUrl: String, private val token: String) {

    suspend fun queue(): QueueSnapshot {
        val raw = request("GET", "/queue")
        return QueueSnapshot(raw = raw, items = parseQueue(raw))
    }

    suspend fun capture(title: String, body: String) {
        val payload = JSONObject()
            .put("title", title)
            .put("body", body)
            .put("directionId", JSONObject.NULL)
            .toString()
        request("POST", "/thoughts", payload)
    }

    suspend fun acknowledge(signalId: String) {
        request("PUT", "/signals/${encode(signalId)}/reviewed")
    }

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

    private suspend fun request(method: String, path: String, body: String? = null): String =
        withContext(Dispatchers.IO) {
            val connection = (URL("$baseUrl$path").openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = 10_000
                readTimeout = 20_000
                setRequestProperty("Accept", "application/json")
                setRequestProperty("Authorization", "Bearer $token")
                if (body != null) {
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                }
            }
            try {
                if (body != null) {
                    connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                }
                val status = connection.responseCode
                val stream = if (status in 200..299) connection.inputStream else connection.errorStream
                val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
                if (status !in 200..299) throw ServerErrors.forStatus(status, text)
                text
            } finally {
                connection.disconnect()
            }
        }

    companion object {
        fun parseQueue(json: String): List<QueueItem> {
            val array = JSONArray(json)
            val items = ArrayList<QueueItem>(array.length())
            for (index in 0 until array.length()) {
                val item = array.getJSONObject(index)
                val timing = item.optJSONObject("timing")
                items.add(
                    QueueItem(
                        id = item.getString("id"),
                        type = item.optString("type", "attention"),
                        actionId = optionalString(item, "actionId"),
                        signalId = item.getString("signalId"),
                        sender = item.optString("sender", ""),
                        summary = item.optString("summary", ""),
                        draftPreview = optionalString(item, "draftPreview"),
                        draftHash = optionalString(item, "draftHash"),
                        bucket = timing?.optString("bucket", "") ?: "",
                    ),
                )
            }
            return items
        }

        /** The approval request body: the draft's fingerprint when the queue gave one. */
        fun approvalBody(draftHash: String?): String {
            val body = JSONObject()
            if (draftHash != null) body.put("bodyHash", draftHash)
            return body.toString()
        }

        private fun optionalString(item: JSONObject, key: String): String? {
            if (item.isNull(key)) return null
            val value = item.optString(key, "")
            return value.ifEmpty { null }
        }

        private fun encode(segment: String): String = URLEncoder.encode(segment, "UTF-8")
    }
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