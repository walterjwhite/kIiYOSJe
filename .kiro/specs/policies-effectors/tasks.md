# Tasks — policies and effectors

Status: partial — tasks 1–2 and 11–13 landed (schemas, loaders, limit
evaluator, capability check, admin routes, Policy/Effectors panels).
Tasks 3–5a have their evaluators (`PolicyRuntime.effectiveLimits`,
`demote`, `checkCapability`) but no event writes or decision-path wiring
yet; task 11's `/policies/:id/decisions` route waits on that wiring;
5–10, 14–18 pending. Order is deliberate:
schema and decision plumbing before any effector that can touch the
network. Every task that touches send gates, auth, or device scopes needs
an issue labelled `human-approved-scope` before work starts (AGENTS.md
hard limits).

## Core model

- [x] 1. `packages/core`: `CapabilitySchema` (closed enum), `PolicySchema`
      (`policies/*.yml` loader: enabled, limits, tiers), `EffectorSchema`
      (`effectors/*.yml` loader: params, steps), `impact` on `DirectionConfigSchema`.
      Loaders follow `directions-loader.ts` conventions: mtime cache, problem
      list, invalid files skipped.
- [x] 2. Limit evaluator (`policy-limits.ts`): the five closed shapes —
      rate (reuse `rate-limits.ts` window machinery), budget, concurrency,
      approvalAbove, scope. Unit tests per shape plus composition (tightest wins).
- [x] 2a. `schedule` limit shape: `deny` wall-clock `"HH:MM"` ranges
      (midnight-wrapping), IANA `timezone` falling back to `time.yml` →
      system local, `defer`-to-window-end default with `mode: "deny"`
      opt-out, invalid zone fails closed. `GET/PUT /admin/time` +
      Settings → Time & scheduling for the operator zone.
- [x] 2b. `effort`/`maxEffort` schema fields (inert): `EffortSchema`
      (`low|medium|high`), `effort` on DirectionConfig, `maxEffort` on
      Policy. Req 6 specifies the clamp, the single effort→knobs mapping,
      and comms-draft metering.
- [ ] 3. Tier evaluator: closed condition vocabulary, highest-satisfied-tier
      wins, auto-demotion triggers (guard trip, override spike, denial burst),
      `policy.tier_suggested` / `policy.tier_demoted` / `policy.tier_changed`
      events. Promotion path writes YAML only on operator confirm.
- [ ] 4. Capability check in the decision path beside `decide.ts`:
      `checkCapability(capability, policyName, context)` → allow / propose /
      deny + reason. Existing comms actions declare `comms:send` and flow
      through it; `action.capability_denied` events mirror `send_refused`.
- [ ] 4a. Effort resolution in `checkCapability`: `min(request, maxEffort)`
      clamp with layer-attributed verdict; one `effort → knobs` map
      (model tier, `maxTokens`, step budget) the runner consumes. `low`
      never silently upgrades model tier — defer/deny instead.
- [ ] 4b. Comms-draft metering: draft-phase model calls commit token usage
      to `agent:run` counters with no capability verdict (propose step,
      not an effect).

## Effectors

- [ ] 5. Effector runner (`effector-run.ts`): pre-flight pass evaluates every
      step before any executes; all-or-nothing — any needs-approval step degrades
      the whole composition to one Queue proposal, any denial stops everything.
      Steps execute in order only when all are allowed (decision recorded in
      design.md).
- [ ] 5a. Layer attribution: verdicts and `action.capability_denied` events
      name the deciding layer (policy / effector step / direction binding);
      multiple policies per capability class supported, step's `policy:` selects.
- [ ] 6. First effector `webhook-post` behind `effector:webhook` capability +
      `webhook-post` policy (allowlisted hosts via `scope` limit). No model
      calls — proves the composition and audit path end to end.
- [ ] 7. Second effector `ack-reply` mapping onto the existing comms path —
      proves effector/comms unification without new egress.
- [ ] 8. `review-request` effector (net:read → agent:run → net:write:github)
      — the demo-video beat. Depends on tasks 5–7 and the device-scope decision.

## Direction integration

- [ ] 9. `effectors:` + `impact:` on DirectionConfig; impact→autonomy clamp
      table; irreversible-class capability block. Classifier-inert: tags never
      enter prompts. `decide.ts` tests for each clamp.
- [ ] 10. Queue proposal shape for composed actions: one proposal carrying
      the step trace; approve executes remaining gated steps (or re-proposes —
      per open question 1).

## Server + extension

- [x] 11. Admin routes `GET/PUT /policies`, `GET/PUT /effectors` (YAML
      read/write, same pattern as directions); `GET /policies/:id/decisions`
      for the recent-decisions table. (Decisions route deferred — it needs
      the capability check wired into the action path first.)
- [x] 12. Extension Policy panel: list → detail (toggle, limit rows, tiers,
      used-by, decisions). (v1: list → detail with enabled toggle, YAML
      view + edit, open-file; typed limit rows, tiers display, used-by, and
      the decisions table are follow-ups.)
- [x] 13. Extension Effectors panel: list → detail (params, step verdicts,
      bound directions). (v1: list → detail with YAML view + edit,
      open-file; step verdicts and bound directions need the decision-path
      wiring.)
- [ ] 14. Directions panel shows bound effectors + impact pills (read-only
      badges; editing stays in YAML or the detail screens).

## Docs, eval, gates

- [ ] 15. `privacy-data.md`: effector steps may send signal-derived content
      to webhook hosts and model providers — document per-policy egress.
- [ ] 16. Eval: fixture signals bound to a test effector; assert denials,
      clamps, and proposal shape. No live provider calls (AGENTS.md).
- [ ] 17. CHANGELOG + README + steering note that policies/effectors are
      the agentic-action authority layer; MCP transport explicitly deferred.
- [ ] 18. Demo beat (optional, pairs with the pitch video): pr-pings →
      review-request proposal in Queue with capability trace.
