# Design — policies and effectors

## Model

```
Direction (existing, extended)
  ├── effectors: [review-request, ack-reply]   NEW — binding list
  ├── impact: [external-comms]                  NEW — ceilings
  ├── effort: low                               NEW — request, clamped
  └── posture / autonomy / confidenceMin / guards (unchanged)

Policy  (policies/*.yml)          Effector (effectors/*.yml)
  name: github-write                name: review-request
  governs: net:write:github         params: { reviewers?, maxDiffLines }
  enabled: true                     steps:
  maxEffort: medium                   - capability: net:read:github
  limits:                               policy: github-read
    - rate: {per: hour, max: 20}         params: { pr: "{{signal.pr}}" }
    - approvalAbove: {count: 1}        - capability: agent:run
  tiers:                                policy: agent-run
    - after: {approvedActions: 20}      - capability: net:write:github
      limits: [ ... ]                     policy: github-write
                                      - capability: net:write:github:merge
                                        policy: github-merge   # never enabled
```

- A **capability** is a closed enum naming a primitive class of effect:
  `comms:send`, `net:read:<service>`, `net:write:<service>[:<verb>]`,
  `fs:read:workspace`, `fs:write:workspace`, `agent:run`,
  `effector:webhook`. Irreversible verbs (`merge`, `send-external`) live in
  their own capability so policies can lock them independently.
- A **policy** governs one capability (or a named set). `enabled: false` is
  the default for every capability introduced by this spec.
- An **effector step** names capability + governing policy + params. The
  policy need not exist — a missing policy means denied (fail-closed).
- A **`schedule` limit** denies wall-clock windows (`deny: [["08:00",
  "18:00"]]`, `"HH:MM"` ranges that wrap midnight when end < start). Times
  evaluate in the limit's `timezone`, else the operator's `time.yml`
  setting (Settings → Time & scheduling), else system local. Violations
  `defer` to the window's end by default; `mode: "deny"` fails closed for
  actions whose context would be stale by then.
- **Effort** is the third axis after authority and quantity: `low` /
  `medium` / `high`, requested on a Direction (`effort:`) or effector step
  param, capped by the governing policy's `maxEffort`. Effective effort is
  `min(request, ceiling)` — a request can only spend less. The enum maps
  to concrete knobs (model tier, `maxTokens`, step budget) in exactly one
  place at run time; `low` never silently upgrades to a stronger model.
  Comms drafting _meters_ `agent:run` usage without a verdict — drafting
  is the propose step, and gating it would fail-close the core loop.

## Decision flow

```
signal → classify → direction match
  → decide.ts: posture → disposition (unchanged)
  → if disposition produces actions:
      comms reply     → capability comms:send → comms-send policy + existing gates
      effector bound  → PRE-FLIGHT: evaluate every step against policy
                        (no side effects yet)
                          all allowed     → execute steps in order
                          any needs-approve→ whole composition → ONE Queue proposal
                          any denied      → stop, emit event, nothing runs
      autonomy draft  → whole composition → ONE Queue proposal (always)
```

Pre-flight is what makes compositions safe: policy checks run before any
step executes, so a gated or denied last step can't leave half-run side
effects (spent agent budget, a posted comment without its review). At
`autonomy: send` the effector acts only when _every_ step is allowed;
otherwise it degrades to a proposal — all-or-nothing, never partial.

## Precedence: three layers, tighten-only

Controls apply at three levels. Each level can only tighten the level above;
the effective decision is the most restrictive, and denials always win.

1. **Policy (global)** — the ceiling for a capability class, everywhere.
2. **Effector (per recipe)** — each step names its governing `policy:`.
   Several policies MAY govern the same capability (`github-write` vs
   `github-write-strict`); the step's `policy:` field is the per-item
   selector. Step params (e.g. `maxDiffLines`) are step-local constraints.
3. **Direction binding (per use)** — autonomy + impact ceiling, unchanged.

Rules:

- A level NEVER loosens what a level above forbade. `enabled: false` or an
  `irreversible` impact tag is unreachable from below.
- If a signal class needs a meaningfully different action, that is a
  different effector or a tighter impact tag — NOT per-direction per-step
  overrides. Surgical edits to a shared recipe are out of scope.
- Every verdict and denial event names the deciding layer:
  `denied by policy github-write: rate limit` vs
  `clamped by direction impact: irreversible` vs
  `needs approval (policy agent-run)`. "Why didn't it run" must be
  answerable from the event alone.

Open questions carried from the mockup discussion:

1. **Device scope for effectors — DECIDED: `act`.** A paired device may
   hold `send` (approve comms) without `act` (trigger effectors), so a
   phone can approve replies but not kick off agent runs. `act` is in
   `DEVICE_SCOPES` but in no default set; effector execution routes map to
   it when they land.
2. **agent:run budget accounting.** Per-policy daily token budget needs a
   counter — reuse the rate-limits window machinery or a simple
   `policy_usage` table. Table = new migration; windows = no schema change.
   Prefer windows first.
3. **Where capability checks live.** Beside `decide.ts` in
   `packages/pipeline`, called from the action-dispatch path, not inside
   adapters — adapters keep executing, the pipeline decides.

## Trust tiers

- `tiers` is an ordered list; the LAST satisfied tier is effective. Tiers
  are evaluated top-down; first match wins is wrong — use "highest tier
  whose condition holds."
- Condition vocabulary (closed): `approvedActions: N`,
  `overrideRateBelow: 0.05` (windowed, e.g. last 30 days),
  `daysClean: N`. AND-combination only.
- Promotion: learning loop emits a `policy.tier_suggested` event/proposal;
  operator confirms → YAML edit (or API write to the file) →
  `policy.tier_changed` event.
- Demotion: automatic on guard trip / override spike / denial burst →
  effective tier drops, `policy.tier_demoted` event. YAML is NOT rewritten
  on demotion — the file records granted trust, runtime records current.

## Failure behavior

- Policy file missing for a referenced capability → denied.
- Effector file missing/invalid → binding direction's effector list shows a
  load problem; signal falls through to normal disposition.
- Policy store unreadable → all non-comms capabilities denied; comms path
  unaffected (it has its own gates).
- Pause flag → no step executes; Queue proposals still created.

## UI

- `Policy` and `Effectors` section panels in the extension, list → detail,
  same shell as Directions/Learnings.
- Policy detail: enabled toggle, limit rows (type select + value + unit,
  add/remove), tier list with current marked and suggestions badged, used-by
  list, recent decisions table.
- Effector detail: params, step list with per-step policy + live verdict,
  bound directions.
- Reads/writes go through the YAML files via new admin routes
  (`GET/PUT /policies`, `GET/PUT /effectors`) — same pattern as directions.

## Explicitly not doing

- No Rego/CEL/expression engine. Limits are data, evaluated by code.
- No model-authored policies or impact tags.
- No MCP transport (seam reserved only).
- No change to existing comms gate semantics.
