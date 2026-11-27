# Design — safety and send gating

## Single choke point

All sends go through the gates in `send-gates.ts` and the claim in `send-intent.ts`: the
automatic path (`autosend`) and the approve path (`routes/actions.ts`). Adapters expose `send`
but never decide. For one send:

1. The Direction is read fresh from the database.
2. The gates are evaluated by a pure function that returns `{ allowed, gates, blockedBy }`:
   `autoSendGates` (five gates) for an automatic send, `approvalGates` (adapter capability, no
   pause flag, non-empty draft) for an approval. A refusal is recorded as `action.send_blocked`
   (automatic) or `action.send_refused` (approval), with the gate results and no content.
3. The action is claimed: one atomic update from `proposed` to `sending` plus an
   `action.send_intent` event carrying the key `mind-send-<action id>`. No new table.
4. The gates are read again, then `adapter.send(draft)` is called. The providers take no
   idempotency key, so the claim is what prevents a duplicate.
5. The action becomes `sent` or `failed`, and an `action.sent` or `action.failed` event is written.

An approval also carries the `bodyHash` of the draft the operator was shown, and is refused if
the draft changed since (`draft_changed`, 409) or was edited and no hash was sent (`approval_required`, 428).

## Idempotency per provider

- Built: a send interrupted by a crash is marked `failed` at the next start with an
  `action.send_interrupted` event. It is never retried automatically, and the operator checks the
  Sent folder first.
- Not built: looking up the Sent folder by a header (`X-Mind-Intent`) and using the Matrix
  transaction id as an idempotency key. The intent is never marked `unknown`.

## Pause

A flag file or database row read on every send. Pause is checked inside step 4,
not cached, so it takes effect for in-flight batches.

## Injection defense

Prompts wrap content in delimiters and instruct the model to treat it as data.
That is a mitigation, not a control. The controls are structural: posture comes
from the Direction, autonomy from config, and the model only chooses among
allowed outcomes. Output is parsed with zod; unknown values are rejected.

## Testing

- Gate matrix: one test per gate, plus all-open.
- Crash test: kill after provider call, restart, assert no resend.
- Injection corpus with a stub model that obeys the hostile text.
- Gates re-checked at send time: flip a gate between decide and send.

## Decisions to keep

- The empty-draft check is a gate, not a validation, so it shows up in the audit trail.
- No "force send" flag. Operators who want to bypass approval set `autonomy: send`
  on a Direction and enable sending explicitly.
