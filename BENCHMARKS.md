# Model provider benchmarks — 2026-11-28

> **2026-12-03 addendum:** fixture set has grown to 62 (60 counted), so fail
> counts are not comparable to the table below. A live run of
> `gemini-3.5-flash-lite` (Google free tier) scored **100% recall, 76.3%
> precision, 0% false-absorb, 0 gate violations** — at or above every target
> and comparable to Cerebras `qwen-3.8-27b` v5, and it repeated identically
> with rapid-fire retries (250 ms backoff). Structured output worked, so the
> "Gemini not viable" note below is outdated **for flash-lite only**.
> `gemini-3.5-flash` collapsed on the same run: a few calls succeeded, then
> the free-tier quota/demand cap failed every remaining call (10.3% recall,
> stub fallbacks). The bigger Gemini models remain impractical on the free
> tier — flash-lite is the only reliable Google option. Draft prose quality
> is not measured by this harness.

Live eval of `packages/pipeline/eval/fixtures.json` (45 fixtures, 43 counted)
through each provider with a local `sensitive.yml` (never committed). Same harness,
same fixtures, same call queue — only provider/model/baseURL changed via a
temporary `MIND_CONFIG_DIR`. Costs are approximate pay-as-you-go; all runs
completed without gate violations.

> Note: results marked "prompt v4" predate the sensitive-topic prompt fix
> (classify v5, PR #26). The v5 run is the current-baseline number.

## Results

| Provider / model                           | Prompt | Recall | Precision | False-absorb | Fails | Runtime  | Verdict                                         |
| ------------------------------------------ | ------ | ------ | --------- | ------------ | ----- | -------- | ----------------------------------------------- |
| OpenRouter `qwen/qwen3-32b`                | v4     | 100%   | 74.2%     | 0%           | 8     | ~25 min  | Best overall                                    |
| Cerebras `qwen-3.8-27b`                    | v5     | 100%   | 74.2%     | 0%           | 9     | ~2 min   | Best speed; ties OR on quality                  |
| Cerebras `qwen-3.8-27b`                    | v4     | 100%   | 63.9%     | 0%           | 15    | ~2 min   | Superseded by v5                                |
| OpenRouter `llama-3.3-70b`                 | v4     | 95.7%  | 75.9%     | 7.1%         | 9     | ~5 min   | Good precision, unsafe absorbs                  |
| Cerebras `gpt-oss-120b`                    | v4     | 69.6%  | 94.1%*    | 26.9%        | 8     | ~100 min | Disqualified — swallows boss mail               |
| Cloudflare `@cf/qwen/qwen3.8-27b`          | v4     | 65.2%  | 75%       | 0%           | 16    | ~40 min  | Mostly stub fallbacks (reasoning model)         |
| OpenRouter `gpt-oss-20b`/`120b`            | v4     | 60.9%  | 70%       | 39%          | 16    | ~12 min  | Disqualified — absorbs decisions                |
| OpenRouter `deepseek-chat-v3.1`, `kimi-k2` | v4     | —      | —         | —            | 20    | —        | Structured output rejected upstream → all stubs |
| Gemini `3.8-flash` (native)                | v4     | 13%    | —         | —            | 23    | ~2 min   | Thinking model breaks `generateObject`          |

\* gpt-oss-120b's precision is misleading: it absorbs nearly everything, so it
rarely escalates. High precision + low recall + high false-absorb = worst
safety profile of anything tested.

## Why these results

**Structured-output compatibility is the real filter, not intelligence.**
`classify()` depends on strict JSON-schema output. DeepSeek, Kimi, and Gemini
3.x all failed at the transport level (unparseable or rejected
`response_format`), collapsing to zero-confidence stubs — their scores measure
the stub, not the model. Any provider considered must first pass a single
live classify call.

**Recall and false-absorb matter more than precision.** A missed escalation
(boss decision absorbed silently) is far costlier than an extra Thought.
gpt-oss models fail exactly here: confident `answerable=true` on messages that
need a human. Precision differences among the survivors (63.9% vs 74.2%) are
mostly over-escalation noise on a 43-fixture sample — meaningful but second-order.

**Cerebras `qwen-3.8-27b` vs OpenRouter `qwen3-32b` — effectively tied.**
Identical recall/precision/false-absorb after prompt v5. Cerebras wins on
speed (~2 min vs ~25 min per eval — OR routes through slower upstream
providers) and cost (free trial tier). OR wins on model variety (one key →
hundreds of models for future comparisons) and paid-tier rate limits. Either
is a sound production choice; switching costs nothing but an `ai.yml` edit.

**Prompt version mattered as much as provider.** The sensitive-topic prompt
fix (v4→v5) moved Cerebras precision 63.9%→74.2% and eliminated all
financial-topic escalations on routine payment fixtures — matching OR
qwen3-32b's score. Model quality and prompt quality are interchangeable levers
here; the prompt fix benefits every provider.

## Caveats

- 43 counted fixtures is a small sample; ±1–2 borderline calls swing
  precision several points. Issue #25 tracks fixture expansion for stabler
  numbers.
- Live runs use a local `sensitive.yml` (never committed); fixture expectations are
  generic, so absolute precision is understated relative to a neutral config.
- OR results depend on which upstream provider OR routes to on a given day;
  a rerun could pick a different backend.

## Addendum — 2026-12-03 (Groq free tier, Gemini flash-lite)

62 fixtures / 60 counted, live calls, prompt v5. Groq results below are after
the strict-schema fix (#104): Groq 400s any `json_schema` whose `required`
omits a `properties` key, so `generateStructured` now sends a fully-required
schema to Groq — without it every call fell back to the stub and scored like
the stub, not the model.

| Provider / model                                        | Recall | Precision | False-absorb | Fails     | Notes                                                                   |
| ------------------------------------------------------- | ------ | --------- | ------------ | --------- | ----------------------------------------------------------------------- |
| Groq `qwen/qwen3.8-27b` classify + `gpt-oss-120b` draft | 89.7%  | 89.7%     | 9.7%         | 7         | Best Groq combo; misses recall/false-absorb targets                     |
| Groq `gpt-oss-20b` classify                             | 55.2%  | 84.2%     | 31.7%        | 33        | Over-absorbs; consistent with the OR gpt-oss verdict above              |
| Groq `gpt-oss-120b` classify (8-fixture probe)          | —      | —         | —            | 4/8       | Fixed the sensitive-topic absorbs of 20b but missed routine surfacing   |
| Groq `llama-3.3-70b-versatile`                          | —      | —         | —            | all stubs | Model no longer in Groq's catalog; probe answers then every call failed |
| Gemini `gemini-3.5-flash-lite` (both roles)             | 100%   | 76.3%     | 0%           | ~10–12    | Two full runs, identical metrics; still the best free-tier score        |
| Gemini `gemini-3.5-flash`                               | 10.3%  | —         | —            | —         | Collapsed mid-run: quota/"high demand" on free tier, not viable         |

Takeaways: Groq's free tier is real and fast, and `qwen3.8-27b` is a credible
classifier — but it still trails `gemini-3.5-flash-lite` on the two safety
metrics (recall 89.7 vs 100, false-absorb 9.7% vs 0%). gpt-oss models remain
disqualified for classify on every provider tested. Groq's remaining chat
models are `qwen3.8-27b` and the two gpt-oss sizes; llama is gone.

## Providers not viable (for now)

- **Gemini**: 3.x _thinking_ models return unparseable structured output
  through `@ai-sdk/google` `generateObject`. `gemini-3.5-flash-lite` via the
  provider's OpenAI-compatible endpoint works fine (see addendum) — the old
  "not viable" verdict applied only to the thinking models.
- **Groq**: signup was blocked on 2026-11-28 but worked on 2026-12-03. Its
  gpt-oss chat models over-absorb (see addendum); `qwen/qwen3.8-27b` is the
  viable classifier but trails Gemini flash-lite on recall/false-absorb.
- **Mistral**: API requires paid billing activation; key is valid and backed
  up (`ai-key-mistral`) for a future run.
- **Together / Fireworks / DeepInfra**: no meaningful free tier; OpenRouter
  already covers the same model families.
