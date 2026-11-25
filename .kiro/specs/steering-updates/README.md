# Steering updates

**Applied 2026-11-25**, with the additions below merged by hand. Kept for the record.

`steering.patch` brought the policy steering files in line with what was built. It was a
draft until applied. To reapply on a fresh checkout, review it, then:

```bash
git apply --check .kiro/specs/steering-updates/steering.patch   # confirms it applies
git apply .kiro/specs/steering-updates/steering.patch
git diff .kiro/steering                                         # read it before committing
```

Policy steering is a protected path. If an agent or a pull request applies it, the issue
needs `human-approved-scope`.

## What each file gains

| File               | Change                                                                                                                                                                                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `security.md`      | Rule 2: data tags and the pattern hold lower the chance of obedience but the gates are the defense. Rule 9: the ACP client cancels permission requests. New rules 13 (a model failure is not a judgement) and 14 (never log a model error object). Threat table: three rows. |
| `privacy-data.md`  | Inventory rows for `sensitive.yml`, `resilience.yml`, and signals held for the model. Rule 3: model errors log type, status, and code only.                                                                                                                                |
| `product.md`       | Safety posture: sensitive-topic and injection holds; a signal is retried, never guessed, when the model is down.                                                                                                                                                             |
| `ai-quality.md`    | Eval commands, `liveCheck` and `known` fixtures, where prompt versions are recorded (the `signal.processed` event, not the `actions` row), and the real defer-and-retry behavior.                                                                                            |
| `performance.md`   | The resilience defaults and where they live.                                                                                                                                                                                                                                 |
| `observability.md` | `/health` reports the circuit and held signals. Never log a model error object.                                                                                                                                                                                              |
| `tech.md`          | New dependencies and the eval command.                                                                                                                                                                                                                                       |
| `structure.md`     | Where eval data and the runner live.                                                                                                                                                                                                                                         |
| `testing.md`       | The eval layer paths, and the rule that a CommonJS named import can pass tests and still fail in the built server.                                                                                                                                                           |

## Added after the patch was drafted

The patch does not yet cover the focus set and the digest. When you apply it, also add:

- `privacy-data.md`: inventory rows for `focus.yml`, `triage.yml`, and `digest.yml` (config, operator-owned,
  not sent anywhere; the digest interests are sent to the model only as the instruction for a summary you request),
  and a row for filed signals, which are stored like any signal until retention removes them.
- `product.md`, safety posture: a signal the model is confident is an advert, news, or a newsletter, and that needs
  nothing back, is filed to a digest instead of the Queue. Your own Directions come first, and anything with a deadline
  or a question is never filed. The digest is pulled, never pushed.
- `ai-quality.md`: the classify prompt is version 3 and returns a category. Filing depends on it, so a prompt or model
  change needs the `--live` evaluation, and a rise in `signal.unfiled` events means wrong filings.
- `structure.md`: `GET /goals`, `/digest`, and the settings routes `/admin/focus`, `/admin/triage`, `/admin/digest`.

From live refresh:

- `performance.md`, Process: "Refresh is on review cadence, not a tight poll" becomes: the extension holds one
  `kindsOnly` event stream and reloads a panel only when an event it shows arrives, debounced, and only while it is
  visible; a page never redraws under the operator's input.
- `observability.md`: `ai.call.started` and `ai.call.finished` events, their allowlisted fields, and that they are
  written per model call (about two rows per call).

From `.kiro/specs/pr-resolution` (moving mail to Trash, and the Sending switches):

- `security.md`, assets table: a row "Mailbox write (Trash) | pipeline gates | adapter `canTrash`, the Direction's
  `resolve` rule and autonomy, the 'Allow moving mail to Trash' switch, no pause flag, not held; re-checked before the
  call". Rule 3: automatic sends are allowed by the Sending switch or `MIND_SEND_ENABLED` (which wins when set), and
  only the operator's own token may change either switch. Threat table: "A forged notification email links to a real
  PR | links come from the email's own Message-ID, so only that email can be trashed; Trash is restorable for 30 days |
  pr-resolution tests", and "A paired device turns sending on | `/admin/sending` and `/resolutions` writes are denied to
  every device scope | devices tests".
- `product.md`, safety posture: sending needs the Sending switch (or `MIND_SEND_ENABLED`); moving mail to Trash has its
  own switch and gates, and is bounded by the Direction's autonomy.
- `privacy-data.md` already has the `sending.yml` row.

## Decisions in the patch you may want to change

- `ai-quality.md` now says prompt versions live on the event. The original wording says the
  `actions` row stores them. Storing them on the row needs a migration, which is a separate
  approved change; the patch states what is true today.
- `product.md` lists sensitive topics and injection holds under safety posture. If you would
  rather keep that file to the thesis and non-goals, drop that hunk and keep the one in
  `security.md`.
