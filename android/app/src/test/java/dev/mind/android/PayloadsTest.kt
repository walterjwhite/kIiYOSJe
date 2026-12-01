package dev.mind.android

import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * One synthetic fixture per endpoint the phone reads. The point is not that the
 * fields exist today but that the phone keeps working when the server adds a
 * field it does not know, drops an optional one, or sends null.
 */
class PayloadsTest {

    @Test
    fun `queue keeps the goal, the buttons and the offline payload`() {
        val raw =
            """
            [
              {
                "id": "action:7",
                "type": "reply",
                "actionId": "7",
                "signalId": "sig-9",
                "thoughtId": "goal-1",
                "goalId": "goal-1",
                "adapter": "gmail",
                "account": "ada@example.test",
                "sender": "ada@example.test",
                "subject": "Release notes",
                "summary": "Can you review the release notes?",
                "draftPreview": "Yes, today.",
                "draftHash": "0123456789abcdef",
                "receivedAt": "2026-11-29T10:00:00.000Z",
                "plannedFor": "2026-11-30",
                "timing": { "bucket": "now", "reason": "A person is waiting", "actBy": "2026-11-29T12:00:00.000Z" },
                "actions": [
                  { "id": "approve", "label": "Approve & send", "kind": "approve" },
                  { "id": "later", "label": "Later", "kind": "openLink", "linkPrefix": "https://x", "linkAvailable": false }
                ],
                "somethingNew": true
              }
            ]
            """.trimIndent()

        val item = Payloads.queue(raw).single()
        assertEquals("goal-1", item.goalId)
        assertEquals("now", item.bucket)
        assertEquals("A person is waiting", item.bucketReason)
        assertEquals("2026-11-30", item.plannedFor)
        assertEquals(2, item.actions.size)
        assertFalse(item.actions[1].linkAvailable)
        assertEquals(raw, QueueSnapshot(raw = raw, items = Payloads.queue(raw)).raw)
    }

    @Test
    fun `queue tolerates a thin row and skips one without an id`() {
        val items = Payloads.queue("""[{"id":"signal:3","signalId":"sig-3","timing":null},{"signalId":"nope"}]""")
        val item = items.single()
        assertEquals("attention", item.type)
        assertNull(item.actionId)
        assertEquals("", item.summary)
        assertEquals("", item.bucket)
        assertTrue(item.actions.isEmpty())
    }

    @Test
    fun `goals read focus, children and why they resurfaced`() {
        val goals = Payloads.goals(
            """
            [
              {
                "id": "g1", "title": "Ship the release", "body": "The notes are ready.",
                "nextAction": "Ask Ada to review", "reviewAt": "2026-12-01T09:00:00.000Z",
                "escalateBy": null, "parentId": "g0", "focused": true,
                "resurfaced": ["new_signal"], "stale": false, "lastActivityAt": "2026-11-30T08:00:00.000Z"
              }
            ]
            """.trimIndent(),
        ).single()
        assertTrue(goals.focused)
        assertEquals(listOf("new_signal"), goals.resurfaced)
        assertEquals("g0", goals.parentId)
        assertNull(goals.escalateBy)
    }

    @Test
    fun `digest reads the filed groups, time sensitive items and new signals`() {
        val digest = Payloads.digest(
            """
            {
              "forYou": [{"id":"s1","sender":"news@example.test","subject":null,"category":"news",
                          "receivedAt":"2026-11-30T07:00:00.000Z","summary":null,"matched":["release"],"muted":true}],
              "news": [], "adverts": [], "total": 1,
              "timeSensitive": [{"id":"t1","kind":"meeting","title":"Standup","spoken":"Standup at nine"}],
              "newSignals": [{"id":"s2","adapter":"gmail","account":null,"sender":"ada@example.test",
                              "subject":"Hi","summary":null,"receivedAt":"2026-11-30T08:00:00.000Z",
                              "goalId":"g1","goalTitle":"Ship"}],
              "unknown": {"ignored": true}
            }
            """.trimIndent(),
        )
        assertEquals(1, digest.forYou.single().let { if (it.muted) 1 else 0 })
        assertNull(digest.forYou.single().subject)
        assertEquals("Standup", digest.timeSensitive.single().title)
        assertEquals("Ship", digest.newSignals.single().goalTitle)
    }

    @Test
    fun `signals and one signal's explain payload`() {
        val list = Payloads.signals(
            """[{"id":"s1","adapter":"gmail","sender":"ada@example.test","body":"Text","kind":"question",
                "receivedAt":"2026-11-30T08:00:00.000Z","disposition":"promoted","recipients":["me@example.test"],
                "cc":[],"bcc":null,"transformedSummary":"A question"}]""",
        ).single()
        assertEquals(listOf("me@example.test"), list.recipients)
        assertEquals("A question", list.summary)
        assertTrue(list.cc.isEmpty())

        val detail = Payloads.signalDetail(
            """
            {
              "signal": {"id":"s1","adapter":"gmail","sender":"ada@example.test","body":"Text",
                         "kind":"question","receivedAt":"2026-11-30T08:00:00.000Z","disposition":"promoted"},
              "direction": {"id":"work/ada","name":"Ada"},
              "thought": {"id":"g1","title":"Ship","state":"goal","nextAction":"Reply"},
              "events": [{"id":"e1","at":"2026-11-30T08:01:00.000Z","actor":"system",
                          "kind":"signal.processed","payload":"{\"signalId\":\"s1\"}"}]
            }
            """.trimIndent(),
        )
        assertEquals("Ada", detail.directionName)
        assertEquals("Ship", detail.thoughtTitle)
        assertEquals(1, detail.events.size)
        assertEquals("s1", detail.events.single().let { Payloads.trace(listOf(it)).single().signalId })
    }

    @Test
    fun `directions carry their file and their counts`() {
        val row = Payloads.directions(
            """[{"id":"work/ada","name":"Ada","scopeKind":"person","scopeValue":"ada@example.test",
                 "posture":"draft","autonomy":"draft","confidenceMin":0.72,"standard":"Short, warm.",
                 "enabled":true,"signals":12,"absorbed":9,"proposed":2,"discarded":1,"overrideRate":0.25}]""",
        ).single()
        assertEquals("directions/work/ada.yaml", row.file)
        assertEquals(0.25, row.overrideRate!!, 0.0001)
        assertEquals(0.72, row.confidenceMin, 0.0001)
    }

    @Test
    fun `learnings separate the notes from the files that could not be read`() {
        val payload = Payloads.learnings(
            """{"dir":"/learnings","learnings":[{"id":"l1","path":"/learnings/l1.md","title":"Be brief",
                "applies":"draft","direction":"work/ada","enabled":true,"body":"Keep it short.",
                "updatedAt":"2026-11-29T10:00:00.000Z"}],"problems":[{"path":"/learnings/bad.md","problem":"no title"}]}""",
        )
        assertEquals("Be brief", payload.learnings.single().title)
        assertEquals("/learnings/bad.md: no title", payload.problems.single())
    }

    @Test
    fun `proposals and insights are read-only on the phone`() {
        val proposal = Payloads.proposals(
            """[{"eventId":"e1","at":"2026-11-30T02:00:00.000Z","status":"pending","source":"loop",
                 "proposal":{"kind":"narrow","directionId":"work/ada","field":"confidenceMin",
                 "currentValue":0.7,"proposedValue":0.8,"rationale":"Too many discards",
                 "evidence":{"total":10,"discarded":3,"sent":6,"overrideRate":0.3}}}]""",
        ).single()
        assertEquals("70%", proposal.currentValue)
        assertEquals("80%", proposal.proposedValue)
        assertTrue(proposal.evidence.contains("discarded 3"))
        assertEquals(
            "Fewer proposals are needed.",
            Payloads.insights("""[{"at":"2026-11-30T02:00:00.000Z","insight":"Fewer proposals are needed.","proposalCount":2}]""")
                .single().insight,
        )
    }

    @Test
    fun `reclassification history comes from the event log`() {
        val events = Payloads.events(
            """[{"id":"e1","at":"2026-11-30T02:00:00.000Z","actor":"user","kind":"signal.reclassified",
                 "payload":"{\"signalId\":\"s1\",\"fromDirectionId\":\"news\",\"toDirectionId\":\"work/ada\",\"reason\":\"wrong\"}"},
                {"id":"e2","at":"2026-11-30T02:01:00.000Z","actor":"system","kind":"action.sent","payload":"{}"}]""",
        )
        val row = Payloads.reclassifications(events).single()
        assertEquals("work/ada", row.toDirectionId)
        assertEquals("news", row.fromDirectionId)
        assertEquals("wrong", row.reason)
    }

    @Test
    fun `metrics read the numbers the extension shows`() {
        val metrics = Payloads.metrics(
            """{"window":"7d","signals":100,"thoughts":20,"ratio":5.0,"absorbed":60,"absorbRate":0.6,
                "overrideRate":0.1,"avgTimeToDecisionMs":3600000,"sendsWithoutRevert":4,
                "byDirection":[{"id":"d1","name":"Ada","signals":10,"absorbed":6,"absorbRate":0.6,
                                "overrides":1,"overrideRate":0.1}],
                "byChannel":[{"adapter":"gmail","count":90}],
                "dailyVolume":[{"day":"2026-11-30","count":12}]}""",
        )
        assertEquals(5.0, metrics.ratio!!, 0.0001)
        assertEquals("Ada", metrics.byDirection.single().name)
        assertEquals(12, metrics.dailyVolume.single().count)
        assertEquals(90, metrics.byChannel.single().count)
    }

    @Test
    fun `coverage reports the weeks it was given`() {
        val report = Payloads.coverage(
            """{"target":0.6,"weeks":2,"buckets":[{"weekStart":"2026-11-24","signals":10,"absorbed":6,"directions":3},
                {"weekStart":"2026-12-01","signals":5,"absorbed":4,"directions":4}]}""",
        )
        assertEquals(2, report.buckets.size)
        assertEquals(2, report.weeks)
        assertEquals(0.6, report.target!!, 0.0001)
        assertEquals(4, report.latest!!.directions)
        assertEquals(10.0 / 15.0, report.overall!!, 0.0001)
        assertNull(Payloads.coverage("{}").target)
    }

    @Test
    fun `activity lists the weekly files newest first, as sent`() {
        val payload = Payloads.activity(
            """{"dir":"/activity","entries":[{"path":"/activity/2026/11.24/30","week":"2026-11-30","modifiedAt":null}]}""",
        )
        assertEquals("/activity/2026/11.24/30", payload.entries.single().path)
        assertNull(payload.entries.single().modifiedAt)
    }

    @Test
    fun `a journal note's text is read from its payload`() {
        val note = Payloads.events(
            """[{"id":"e1","at":"2026-11-30T09:00:00.000Z","actor":"user","kind":"journal.note",
                "payload":"{\"text\":\"Remember the launch\"}"}]""",
        ).single()
        assertEquals("Remember the launch", note.noteText)
        // A payload that is not JSON is shown as it is rather than dropped.
        assertEquals("plain", Payloads.events("[{\"payload\":\"plain\"}]").single().noteText)
    }

    @Test
    fun `a model trace reads each call and each skipped step`() {
        val trace = Payloads.trace(
            Payloads.events(
                """[{"id":"e1","at":"2026-11-30T08:00:00.000Z","actor":"system","kind":"signal.processed","payload":"{\"signalId\":\"s1\",\"adapter\":\"gmail\",\"disposition\":\"promoted\",\"directionId\":\"work/ada\",\"matchedBy\":\"interest\",\"ai\":{\"modelMs\":1200,\"calls\":[{\"operation\":\"classify\",\"provider\":\"ollama\",\"model\":\"llama\",\"endpoint\":\"http://localhost:11434/v1\",\"durationMs\":120,\"ok\":true,\"promptChars\":900,\"responseChars\":40}],\"skipped\":{\"draft\":\"autonomy observe\"}}}"}]""",
            ),
        ).single()
        assertEquals("s1", trace.signalId)
        assertEquals("interest", trace.matchedBy)
        assertEquals(1200.0, trace.modelMs, 0.0)
        assertEquals("classify", trace.calls.single().operation)
        assertEquals("http://localhost:11434/v1", trace.calls.single().endpoint)
        assertEquals(900, trace.calls.single().promptChars)
        assertEquals(listOf("draft: autonomy observe"), trace.skipped)
    }

    @Test
    fun `running calls are the started calls without a finish`() {
        val started = Payloads.events(
            """
            [{"id":"e1","at":"2026-11-30T10:00:00.000Z","actor":"system","kind":"ai.call.started",
              "payload":"{\"callId\":\"c1\",\"operation\":\"draft\",\"provider\":\"ollama\",\"model\":\"qwen3:8b\",\"priority\":\"interactive\",\"signalId\":\"s1\"}"},
             {"id":"e2","at":"2026-11-30T10:00:05.000Z","actor":"system","kind":"ai.call.started",
              "payload":"{\"callId\":\"c2\",\"operation\":\"classify\",\"provider\":\"ollama\",\"model\":\"qwen3:8b\"}"},
             {"id":"e3","at":"2026-11-30T09:40:00.000Z","actor":"system","kind":"ai.call.started",
              "payload":"{\"callId\":\"c3\",\"operation\":\"draft\",\"provider\":\"ollama\",\"model\":\"qwen3:8b\"}"},
             {"id":"e4","at":"2026-11-30T10:00:06.000Z","actor":"system","kind":"ai.call.started","payload":"not json"},
             {"id":"e5","at":"2026-11-30T10:00:06.000Z","actor":"system","kind":"ai.call.started","payload":"{\"operation\":\"draft\"}"},
             {"id":"e6","at":"2026-11-30T10:00:00.000Z","actor":"system","kind":"ai.call.started","payload":"{\"callId\":\"c4\"}"}]
            """.trimIndent(),
        )
        val finished = Payloads.events(
            """[{"id":"f1","at":"2026-11-30T10:00:09.000Z","actor":"system","kind":"ai.call.finished",
                 "payload":"{\"callId\":\"c1\",\"ok\":true}"}]""",
        )
        val now = Instant.parse("2026-11-30T10:00:10.000Z").toEpochMilli()
        val running = Payloads.runningCalls(started, finished, now)

        // c1 finished, c3 is 20 minutes old (lost in a restart), e4/e5 cannot be read.
        assertEquals(listOf("c2", "c4"), running.map { it.callId })
        val newest = running.first()
        assertEquals("classify", newest.operation)
        assertEquals("background", newest.priority)
        assertNull(newest.signalId)
        assertEquals(5_000, newest.runningMs(now))
        assertEquals("2026-11-30T10:00:05.000Z", newest.startedAt)
        // The thin call keeps its defaults rather than being dropped.
        assertEquals("", running[1].model)
        assertEquals("other", running[1].operation)
    }

    @Test
    fun `settings payloads keep a key's presence only`() {
        val ai = Payloads.aiConfig(
            """{"provider":"ollama","classifyModel":"llama","draftModel":"llama","baseURL":null,
                "apiKeyConfigured":true,"contextTokens":8192}""",
        )
        assertTrue(ai.apiKeyConfigured)
        assertEquals(8192, ai.contextTokens!!)

        val sending = Payloads.sending(
            """{"send":{"enabled":false,"locked":true},"mailboxWrite":{"enabled":true,"locked":false}}""",
        )
        assertTrue(sending.send.locked)
        assertTrue(sending.mailboxWrite.enabled)
        assertFalse(sending.acknowledgeTrash.enabled)

        val display = Payloads.display("""{"showSubject":true,"preferHtmlBody":true}""")
        assertTrue(display.showSubject)
        assertFalse(display.showCc)

        val quiet = Payloads.notifications(
            """{"enabled":true,"days":[1,2,3],"startHour":22,"startMinute":0,"endHour":7,"endMinute":30,"allowedNow":false}""",
        )
        assertEquals("22:00–07:30", quiet.window)
        assertEquals(listOf(1, 2, 3), quiet.days)

        val status = Payloads.status(
            """{"startedAt":"2026-11-30T07:00:00.000Z","version":"0.3.0","sendEnabled":false,"paused":true,
                "adapters":[{"id":"gmail","account":"ada@example.test","canSend":true}],"lastSignalAt":null,
                "signalsToday":4,"thoughtsOpen":2}""",
        )
        assertTrue(status.paused)
        assertEquals(4, status.signalsToday)
        assertEquals("gmail", status.adapters.single().id)
    }

    @Test
    fun `focus, triage and digest preferences read their values and default`() {
        val focus = Payloads.focus("""{"limit":5,"staleDays":21,"deadlineDays":2}""")
        assertEquals(FocusSettings(5, 21, 2), focus)
        assertEquals(3, Payloads.focus("{}").limit)
        val triage = Payloads.triage("""{"filingEnabled":true,"filingConfidence":0.7}""")
        assertTrue(triage.filingEnabled)
        assertEquals(0.7, triage.filingConfidence, 0.0001)
        val prefs = Payloads.digestPrefs(
            """{"interests":["rust","databases"],"mute":["crypto"]}""",
        )
        assertEquals(listOf("rust", "databases"), prefs.interests)
        assertEquals(listOf("crypto"), prefs.mute)
        assertEquals(emptyList<String>(), Payloads.digestPrefs("{}").interests)
    }

    @Test
    fun `summary and preview payloads default without throwing`() {
        assertEquals(0, Payloads.summary("{}").absorbedToday)
        val preview = Payloads.preview("""{"sampled":50,"wouldMatch":7,"guardsTriggered":1}""")
        assertEquals(7, preview.wouldMatch)
        assertEquals("direction", preview.source)
        assertEquals(3, Payloads.summarizedCount("""{"summarized":3,"requested":4}"""))
    }

    @Test
    fun `a resolution reads the move it is waiting on`() {
        val row = Payloads.resolutions(
            """[{"id":"a1","signalId":"s1","status":"trash_pending","key":"repo#42","state":"closed",
                 "rule":"pr-resolution","sender":"github@example.test","subject":null,
                 "receivedAt":"2026-11-29T10:00:00.000Z","at":"2026-11-30T09:00:00.000Z","movedAt":null}]""",
        ).single()
        assertEquals("trash_pending", row.status)
        assertNull(row.subject)
        assertNull(row.movedAt)
    }
}