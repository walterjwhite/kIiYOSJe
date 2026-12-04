# Requirements — policies and effectors

Status: draft, written 2026-12-03 from the policy-screen design discussion.
Not built. The mockup this spec is based on is `policy-screen-mockup.html`
in the repo root (a design sketch kept for reference; the real UI follows
the Directions/Learnings panel conventions, per Requirement 7).

## Introduction

Today mind's authority model covers outbound _communication_ only: Directions
decide posture/autonomy, `decide.ts` resolves dispositions, adapters send
replies, and `sending.yml` + per-device scopes gate the rest. The next
capability — signals that trigger _work_ (a PR review request, a Teams
status post, an agent run) — needs the same guarantees expressed for actions
that are not replies.

Three new first-class concepts, all YAML in `configDir()` like Directions and
learnings, all diffable and operator-owned:

- **Policy** — a named constraint document on a class of action: on/off plus
  a closed set of typed limits (rate, budget, concurrency, approval
  threshold, per-target scope, wall-clock schedule) and optional trust
  tiers.
- **Effector** — a reusable action recipe: ordered steps, each declaring a
  capability and the policy that governs it, plus parameters. Bound by
  Directions, never invoked directly by a signal.
- **Impact tags** — operator-declared labels on a Direction (`financial`,
  `legal`, `personnel`, `security`, `external-comms`, `irreversible`) that
  clamp autonomy and make irreversible-class capabilities unreachable.

The policy screen mockup shows the intended UX: Policy list/detail and
Effectors list/detail as extension panels, Directions unchanged.

## Requirement 1 — Policies are YAML documents

1. Policies SHALL live in `policies/*.yml` under `configDir()`, parsed with
   the same loader conventions as Directions (mtime cache, problem list,
   invalid files skipped not fatal).
2. Each policy SHALL name the capability class it governs (for example
   `comms-send`, `github-write`, `agent-run`, `webhook-post`). The
   capability vocabulary is a closed enum in `packages/core`; a policy for an
   unknown capability is a load problem, not a silent no-op. Several policies
   MAY govern the same capability class; the effector step's `policy:` field
   selects which applies.
3. A policy SHALL have `enabled` (default **false** for any capability that
   did not exist before this spec — new authority is opt-in) and a `limits`
   list drawn from the closed shape set in Requirement 2.
4. The existing comms gates (`sending.yml` send switch, mailbox write,
   acknowledge+trash, pause flag, per-device scopes, per-adapter pack send
   switches) SHALL keep their current semantics. `comms-send` policy, when
   present, composes with them — it can only tighten, never loosen. Any
   change to gate semantics itself needs an issue labelled
   `human-approved-scope`.

## Requirement 2 — Limits are a closed set of typed shapes

1. `limits` entries SHALL be one of: `rate` (N per minute/hour/day, windowed
   like `rate-limits.ts`), `budget` (tokens or currency per day/week),
   `concurrency` (max parallel), `approvalAbove` (size threshold forcing
   propose-mode), `scope` (per-target cap, e.g. per repo or per host),
   `schedule` (wall-clock `deny` windows of `"HH:MM"` ranges in an IANA
   timezone — the limit's own `timezone`, else the operator's `time.yml`
   setting, else system local; a range ending before it starts wraps
   midnight).
2. The set SHALL NOT grow an expression language. A need that doesn't fit is
   a sign of a missing policy, not a missing operator.
3. Exceeding a limit SHALL defer or deny the action deterministically and
   emit an audit event; it SHALL NOT error the pipeline. A `schedule`
   violation SHALL `defer` until the window's end by default — the action
   is legitimate, just not now — and SHALL `deny` only when the limit sets
   `mode: "deny"` (for actions whose context expires before the window
   does). An invalid timezone SHALL fail closed.

## Requirement 3 — Trust tiers are optional and evidence-gated

1. A policy MAY declare ordered `tiers`. Each tier SHALL have a closed-set
   promotion condition (`approvedActions`, `overrideRateBelow`,
   `daysClean` — combined with AND only) and its own `limits`.
2. Promotion SHALL require operator confirmation. The learning loop MAY
   propose a promotion as a suggestion; it SHALL NOT apply one.
3. Demotion SHALL be automatic and fail-safe: a guard trip, an override-rate
   breach, or a capability denial burst drops the effective tier without
   asking. Demotions and promotions SHALL emit events.
4. The YAML diff SHALL record tier changes — trust history is part of the
   operator's record, like learnings.

## Requirement 4 — Effectors are reusable YAML recipes

1. Effectors SHALL live in `effectors/*.yml` under `configDir()` and SHALL
   declare: `name`, `description`, `params` schema (a small typed map, not
   arbitrary code), and ordered `steps`.
2. Each step SHALL declare a `capability` (closed enum), the `policy` that
   governs it, and params. Step kinds in v1: `modelCall`, `httpRequest`
   (webhook only, allowlisted hosts via the governing policy's `scope`
   limit), `adapterAction` (existing comms path), `fsRead` (workspace only).
3. An effector SHALL be executable only through a Direction binding
   (`effectors:` list on the Direction config). No route, signal, or adapter
   SHALL invoke an effector directly.
4. A composed effector run SHALL appear in the Queue as ONE proposed action
   when the binding Direction's autonomy is `draft`; at `send` it executes
   steps in order, stopping at the first denial.

## Requirement 5 — Impact tags clamp, never decorate

1. `impact` SHALL be an optional list on DirectionConfig drawn from the
   closed set: `financial`, `legal`, `personnel`, `security`,
   `external-comms`, `irreversible`.
2. Tags SHALL be operator-declared only. The classifier SHALL NOT set,
   infer, or be prompted with them — a hostile signal cannot lower its own
   ceiling (same precedent as `sensitiveTopics`).
3. `irreversible` SHALL make capabilities in the irreversible class
   (initially `net:write:github:merge`-equivalents) unreachable regardless
   of autonomy or policy `enabled`. Other tags SHALL clamp effective
   autonomy per a documented table (for example `external-comms` caps at
   draft+approve).

## Requirement 6 — Effort is a bounded request, not a vibe

Authority (may it happen) and quantity (how much over time) are not the
whole story: an action also has an _effort_ — which model tier, how many
tokens per call, how many steps. "This signal is routine, spend less on it"
is a first-class operator control.

1. `effort` SHALL be a closed enum (`low`, `medium`, `high`) requestable
   on a Direction binding and on effector step params. It SHALL map to
   concrete knobs in exactly one place (model tier, `maxTokens`, step
   budget) — never scattered through callers.
2. A policy MAY declare `maxEffort` — the ceiling for its capability.
   Effective effort SHALL be `min(request, ceiling)` under the same
   tighten-only precedence as every other layer, and a clamp SHALL name
   the deciding layer in the verdict.
3. `low` effort SHALL mean the cheapest configured model tier and tight
   token/step budgets; it SHALL NOT silently fall back to a stronger
   model when the cheap tier is unavailable — the call is deferred or
   denied instead.
4. Comms drafting SHALL _meter_ usage against `agent:run` budget counters
   (commit without a verdict) so per-signal token burn is measured even
   though drafting itself is not capability-gated — drafting is the
   propose step, gating it would fail-close the core loop.

## Requirement 7 — One decision point, one audit trail

1. Capability checks SHALL happen in one place beside `decide.ts`, for every
   action kind — existing comms actions declare `comms:send` and are checked
   identically to effector steps.
2. Denials and verdicts SHALL name the deciding layer (policy, effector
   step, or direction binding) so "why didn't it run" is answerable from the
   event alone.
3. Precedence SHALL be tighten-only across three layers — global policy,
   effector step's chosen policy, direction autonomy/impact — and SHALL
   NEVER loosen what a layer above forbade. Per-direction per-step
   overrides of a shared effector SHALL NOT exist.
4. Composed effector runs SHALL be all-or-nothing: a pre-flight pass
   evaluates every step before any executes; if any step needs approval the
   whole composition becomes one Queue proposal, and if any step is denied
   nothing runs.
5. The pause flag SHALL cover effectors: paused means no steps execute,
   proposals still land in the Queue.
6. Whether effector execution needs a new device scope (alongside `send`) is
   an open design question — recorded in `design.md`, decided before build.

## Requirement 8 — UI is list/detail, consistent with existing panels

1. The extension SHALL gain Policy and Effectors panels following the
   Directions/Learnings pattern: list rows → detail screen.
2. Policy detail SHALL show: enabled toggle, typed limit rows (add/remove),
   trust tiers with current tier marked and suggested promotions badged,
   "used by" effectors/directions, and recent decisions.
3. Effector detail SHALL show: params, the step composition mapped to
   policies, bound directions, and per-step verdicts under the current
   policy state.
4. All edits SHALL write the YAML files — the screens never own a parallel
   store.

## Requirement 9 — Explicit non-goals

1. No arbitrary policy language, no CEL/Rego/Opa-style engine — the closed
   limit set is the product.
2. No model-inferred impact tags or capabilities.
3. No MCP transport in v1. Effectors MAY later be MCP clients and mind MAY
   later expose an MCP facade; both are separate specs. This spec only
   reserves the seam (capability names map to tool namespaces).
4. No auto-promotion of trust tiers, ever, without operator confirmation.
5. No new outbound network egress beyond what governing policies allow;
   `httpRequest` steps are webhook-only in v1.
