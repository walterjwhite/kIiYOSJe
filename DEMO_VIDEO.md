# Demo video — submission prompt

A prompt and shot list for generating the submission video: a ~3 minute,
1920×1080, 16:9 screen-capture video with voiceover. It covers the product
overview first, then the VS Code extension. The Android client is not part of
the demo: it has not been exercised on a device, so it is neither shown nor claimed.

Hand **§1 Prompt** and the narration (`node scripts/demo-video/lib/print-narration.mjs`)
to the video tool, or to the person recording and narrating. The rest is preparation and guardrails.

To produce it from real screenshots instead, with a silent video pass and a
separate audio pass, see `scripts/demo-video/lib/README.md`. To build it, run
`scripts/demo-video/make-sample-video.sh` (the sample instance) or
`scripts/demo-video/make-my-vscode-video.sh` (your own VS Code). The narration and shot list live in `scripts/demo-video/lib/shots.json` and nowhere
else; this file does not repeat them, so it cannot drift from what gets recorded.

## 0. At a glance

|           |                                                                               |
| --------- | ----------------------------------------------------------------------------- |
| Length    | About 3:00–3:30 (the narration sets it; check the submission form's limit)    |
| Format    | 1920×1080, 30 fps, H.264 MP4, stereo AAC                                      |
| Audio     | One voice, close-mic or clean TTS, −16 LUFS, music bed optional and low       |
| Captions  | Burned-in short captions plus an `.srt` sidecar                               |
| Footage   | Real screen recording of the running app; no stock footage, no mocked screens |
| Structure | Overview (0:00–0:42) → VS Code extension (0:42–2:38) → close (2:38–2:48)      |
| Extras    | 1280×720 thumbnail; check the submission form for its own length limit first  |

## 1. Prompt

> Produce a 3-minute product demo video for **mind**, a local, single-operator
> attention manager. The tone is calm, precise and technical — a working tool
> being shown to another engineer, not an advertisement. Plain
> English with the serial comma, second person, no hype words ("revolutionary", "seamless",
> "game-changing"), no exclamation marks, no emoji.
>
> **Look:** the real VS Code window on a plain
> desktop background. Zoom only to make text legible; never redraw or
> re-create a screen. Cursor movements are deliberate and slow. Transitions
> are cuts or short cross-fades, no motion-graphics wipes. Lower-third labels
> use the product's own vocabulary (`Queue`, `Signals`, `Directions`,
> `Learnings`, `Analytics`).
>
> **Voiceover:** one calm voice, ~140 words per minute, short sentences, a
> small pause between sections. The narration explains _why_ a screen exists
> before showing what is on it. It never reads UI labels mechanically and
> never describes something that is not visible. A beat that has not been
> recorded yet is not narrated over a slate: it waits until there is footage.
>
> **Structure and timing:**
> 1. 0:00–0:10 — title card over the Queue: "mind — a local attention
>    manager". One sentence on the problem.
> 2. 0:10–0:42 — high-level overview over a simple four-box diagram
>    (sources → Directions → Queue → you). State that everything runs on one
>    machine, the server is the single source of truth, the VS Code extension
>    is the client, and nothing is sent without approval.
> 3. 0:42–1:08 — Analytics first: the coverage curve, absorb rate by week
>    against Directions in force. This is the claim the rest of the video is
>    about, so it opens the extension, not closes it.
> 4. 1:08–1:32 — Directions: the rule table, one Direction open, and **Preview
>    matches** over stored signals — a dry run that writes nothing and never
>    calls the model unless asked.
> 5. 1:32–2:14 — the Queue: goals on the left, items waiting on the right, one
>    item's "when and why", Details (conversation, thought, history),
>    Transcript, the Map drag-link, Focus mode, and a drafted reply whose
>    Approve is the only send (hover only). Say plainly that approval is the
>    only place a send is authorised.
> 6. 2:14–2:38 — the rest: Digest (noise waits, move one back), Learnings
>    (proposals from override history), and Model Trace (every model call on
>    the record).
> 7. 2:38–2:48 — close on the Queue with the product facts: local SQLite,
>    Node, local Ollama by default, BSD-3-Clause, one operator per instance.
>
> **Accuracy rules (non-negotiable):** show only what is on screen. Do not
> depict a real send leaving the machine — the demo uses a no-op adapter, so
> approving authorises a send in the UI but nothing is delivered. Do not claim
> push notifications, badges, an inbox, a hosted service, or multi-user
> support. Do not show real email addresses, message bodies, credentials,
> tokens, or the token file; use the synthetic demo database and blur anything
> that slips in. If a screen fails during recording, cut it rather than
> staging a fake.
>
> **End card:** "mind — BSD-3-Clause — github.com/walterjwhite/kIiYOSJe" over the
> Queue, held for 4 seconds, no music sting.

## 2. Prepare the demo data

Use the demo database, never a real account. It is seeded from synthetic
signals and replayed through the real pipeline, so what the video shows is
real model output.

```bash
npm install
npm run demo:seed         # once: needs a model; see README "Judge path"
npm run demo:serve        # server on 127.0.0.1:8787
```

**No snapshot is committed to this repository**, so the first recording session has
to seed once. After that a snapshot is a real seed against a real model, saved
once, so later recordings need no model and no wait. To make or refresh it (for
example after changing a persona or a Direction):

```bash
export CEREBRAS_API_KEY=...
MIND_DEMO_AI=cerebras npm run demo:seed   # a few minutes; replays three earlier weeks too
npm run demo:summary                      # check the coverage curve rose before you record it
npm run demo:snapshot                     # then commit packages/demo-data/snapshot/
```

Install the extension: download the `.vsix` from the project's GitHub Pages site (see
`README.md`, "Install the extension"), or build and install it once:

```bash
bash scripts/build-extension.sh           # `--no-install` to package only
```

The in-app **Audio** summary needs Piper and is not part of the video: the shot list shows
**Transcript** only. The video's own voiceover is separate (`scripts/demo-video/lib/README.md`).

## 3. Shot list

One row per shot in `shots.json`, in order. Edit the shots there, not here.

| Shot          | Screen          | What it shows                                                                         |
| ------------- | --------------- | ------------------------------------------------------------------------------------- |
| 01-title      | Title card      | The problem, in a sentence or two                                                     |
| 02-analytics  | Analytics       | The coverage curve first: absorb rate by week against Directions in force — the claim |
| 03-directions | Directions      | One rule open; Preview matches over stored signals, no model call                     |
| 04-queue      | Queue           | Goals on the left, waiting items on the right, when each needs you                    |
| 05-link       | Queue → Map     | Drag a signal onto its goal                                                           |
| 06-focus      | Queue           | Focus mode; an urgent signal waits for a break                                        |
| 07-reply      | Queue → Details | A drafted reply; Approve is the only send (hover only)                                |
| 07b-gate      | Queue           | Sends paused: the pause notice, and the draft that reads the same                     |
| 08-digest     | Digest          | Noise waiting; move one back, clear the rest                                          |
| 09-learnings  | Learnings       | A proposal from override history, with its evidence                                   |
| 10-trace      | Model Trace     | Where every model call went                                                           |
| 10b-kiro      | Kiro session    | The loop: a spec, a task, the migration guard, the diff — **pending**                 |
| 11-close      | Queue           | The product facts, then the end card                                                  |

Two of these beats are newer than the rest. `07b-gate` shows a paused send: the
narration describes the pause notice and the unchanged draft, and no shot clicks
Approve, so the video never claims to show a refusal that is not on screen (the
shot list is checked by `extension/test/demo-shots.test.ts`). `10b-kiro` has no
recording yet: it carries a `pending` reason in `shots.json`, and
`scripts/demo-video/lib/lib.mjs` leaves a pending shot out of the cut instead of
covering it with a slate. The cut is **12 shots** until that clip is recorded;
record it, delete the `pending` line, and the narration that is already written
for it joins the script.

## 4. Voiceover

Run `node scripts/demo-video/lib/print-narration.mjs --words` for the script with word
counts. At about 140 words per minute, trim words rather than speeding up.

## 5. On-screen text

Keep captions to one line, lower third, matching the narration:

- `Everything runs on your machine`
- `The server is the single source of truth`
- `Directions are the rules`
- `Approval is the only send`
- `Coverage: absorbed signals vs. Directions in force`
- `BSD-3-Clause · local-first`

## 6. Do not show or claim

- Real accounts, real addresses, real message bodies, API keys, device tokens,
  or the contents of `~/.config/kIiYOSJe/mind/`.
- A reply actually arriving in a mailbox. The demo adapter is a no-op.
- Automatic sending. It requires four gates and is off by default; the demo
  does not have them all open.
- The Android client, device pairing, push notifications, badges, counters, an
  inbox, sync, hosting, teams, or multiple operators. The first two are not part
  of the demo and the rest do not exist.
- System Events as part of the default path — they live under **Developer** on
  purpose. Model Trace is in the shot list as the one Developer view, because it
  shows where every model call went; cut it first if the video runs long.

## 7. Before exporting

- [ ] Every screen was recorded live in one session; no composited fakes.
- [ ] No secret, token, real address or real message body is legible, including
      in any terminal scrollback.
- [ ] The narration matches the visuals; no claim outruns the demo.
- [ ] Audio is normalised, no clipping, music below the voice.
- [ ] Captions are burned in and an `.srt` is exported.
- [ ] Duration fits the submission form; if it is shorter, cut Model Trace,
      then the Directions preview — the curve and the Queue stay.
