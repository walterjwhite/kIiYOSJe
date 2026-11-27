---

## inclusion: auto

# AI quality

The thesis is a ratio: signals absorbed per Thought surfaced. Quality here means
surfacing the right few things and absorbing the rest correctly. A confident wrong
absorb is worse than an extra Thought, so errors are not symmetric.

## What is measured

| Metric            | Definition                                           | Direction                     |
| ----------------- | ---------------------------------------------------- | ----------------------------- |
| Surface recall    | of signals a human would want to see, share surfaced | high, target ≥ 0.95           |
| Surface precision | of surfaced Thoughts, share the operator wanted      | high, target ≥ 0.6 and rising |
| False-absorb rate | absorbed signals later corrected or reopened         | low, target ≤ 0.02            |
| Draft acceptance  | drafts approved without edit or with small edits     | tracked, no target yet        |
| Gate violations   | sends outside Direction autonomy                     | must be 0                     |
| Ratio             | signals ÷ Thoughts per week                          | must rise                     |

Targets are starting points; replace them with measured baselines and record the
date and model.

## Evaluation

- `packages/pipeline/eval` holds labelled synthetic signals (expected Direction,
  surfaced or not) and the runner is `packages/pipeline/src/eval`. Run it with
  `node packages/pipeline/dist/eval/cli.js` after `npx tsc --build`; add `--json` for
  JSON and `--live` for the configured model.
- CI runs the suite with a stub model to guard plumbing. A live-model run is a
  documented manual command whose results are written to the PR. A fixture marked
  `liveCheck` has a recorded answer that only a live run can confirm; the report counts
  them. A fixture marked `known` is a documented gap, listed apart and not counted.
- Compare models and prompts on the same fixtures. Report the metrics above, not
  anecdotes.
- Add a fixture for every misclassification found in real use (after making it
  synthetic).

## Versioning and change control

- Prompts are versioned constants (`prompt-versions.ts`, and `LINK_PROMPT_VERSION`
  in `link.ts`). Each `signal.processed` event records them as `promptVersions`; the
  `actions` row stores them too (`prompt_versions`, with `model_id` for the drafting model),
  for drafts made by the pipeline. Rows made without a model call hold null.
- A prompt or model change ships with eval results before and after. A drop in
  surface recall or a rise in false-absorb blocks the change.
- Pin the default model name in config docs; Ollama default is
  `qwen2.5:3b-instruct`. Small local models draft mediocre text. Say so in docs.

## Filing depends on the category

The classify prompt (version 4) returns a category. A signal the model is confident is
an advert, news, or a newsletter, and that needs nothing back, is filed to the digest.
A prompt or model change therefore needs the `--live` evaluation. A rise in
`signal.unfiled` events (the operator moved a filed signal to the Queue) means wrong
filings.

## Failure behavior

- Model unavailable, timing out, or rate limiting: the signal is stored (disposition
  `new`), a `signal.deferred` event records a log-safe reason and the next try, and a
  worker retries it after 1 minute, doubling to at most 1 hour, up to 8 tries, then
  escalates it with the reason. Three unexpected failures (`signal.retry_failed`) hand
  the signal to the operator (`signal.handed_over`) instead of retrying again. A rejected key or invalid structure holds it for the
  operator with confidence 0. Never auto-absorb or auto-send on failure.
- Structured output is parsed with zod; a parse failure is a recorded outcome,
  not a crash.
- Deadlines are grounded against `receivedAt`, not the current time.
- Unknown sender, low confidence, or a consequential topic surfaces. Confidence
  below the Direction's threshold never absorbs.

## Safety interaction

Model output cannot widen autonomy. Posture is bounded by the matched Direction
and the send gates. Drafts are never sent empty. Content treated as data is
delimited in prompts and covered by the injection corpus.

## Open questions to answer with data, not opinion

- Does Direction coverage growth actually raise the ratio?
- Is literal substring `match()` the main source of catch-all fallthrough
  (`match.ts`; STATUS.md lists synonyms as a known gap)? Measure before replacing it.
- What model size is the minimum for acceptable drafts?
