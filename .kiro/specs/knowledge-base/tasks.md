# Tasks — knowledge base

**Status, 2026-11-25: built outside this repo as a separate extension.** The source is
`vscode-extensions/knowledge-base` in the operator's own `apps` repository (BSD-3-Clause, not part of
the competition entry, not shared for it), packaged as `mind-knowledge-0.0.2`. This repo provides the
read-only `GET /stream/signals` and `GET /stream/events` routes it consumes. See `HANDOFF.md` for the
earlier decisions, and the "Where this stands" section below for how the original tasks map to what was
built. The requirements and design in this folder describe the first plan (extraction inside mind,
Markdown files in git); they are kept for the record and do not describe the extension.

The boundary is HTTP only (`licensing.md`, "Bridges and copied protocol code"): no code from the
extension is copied here, and none of this repo is copied there.

## In this repo

- [x] S1. `/stream/signals` and `/stream/events`: SSE, cursor resume with `Last-Event-ID`, `?since`, `?omitBody`, `?kindsOnly` (`routes/stream.ts`, `stream.test.ts`)
- [x] S2. Update this spec, `STATUS.md`, and the docs to say the knowledge base is a separate extension
- [x] S3. Docs: the extension is described in `README.md` as a separate product that reads the stream, with what it receives
- [x] S4. `privacy-data.md`: the extension is outside mind's one-egress rule. It receives full message bodies over the local stream, stores them and their vectors on this machine (LanceDB, local Ollama embeddings), and in chat sends retrieved excerpts to whichever chat model you select. Record that, and that deleting a signal in mind does not delete it there
- [ ] S5. Decide how mind reads the knowledge base to action items better (the recall hook). The extension runs inside VS Code, so mind's server cannot call it unless it exposes a local read API. Options: a localhost HTTP endpoint with its own token; a shared read-only export file; a headless runner. Pick one, and record failure behavior: when it is down, mind classifies exactly as it does today
- [ ] S6. Spec the recall hook: what is looked up (known sender first, then similar past signals), how much is added to the classify and draft prompts (delimited, capped like learnings, never a Direction change or a send), and that retrieved text is other people's mail and so is untrusted data in every prompt
- [ ] S7. Known-sender lookup (deterministic, no model): the knowledge base says who this sender is; surface instead of absorbing when it says the sender is unknown or important (the old task 14, Q7)
- [ ] S8. Retrieval-assisted classify and draft behind a setting, off by default. An evaluation before and after on the same fixtures (`ai-quality.md`): a drop in surface recall or a rise in false-absorb blocks it
- [ ] S9. Injection corpus for recalled text (a hostile past email retrieved into a prompt), in the pipeline tests
- [ ] S10. Kill criterion, from `HANDOFF.md`: after four weeks of use, if you looked something up while actioning a signal fewer than a few times a week and cannot name the next improvement, stop. Confirm or change the numbers

## In the extension (its own repository, listed here so it is not forgotten)

Built in 0.0.2: live import with resume, one LanceDB table upserted by signal id, local embeddings
(Ollama `nomic-embed-text`), a sidebar list, **Search** (semantic), `@knowledge` chat with citations,
body import switchable (`includeBody`), index derived and rebuildable from the stream.

- [ ] X1. Policies for what becomes knowledge rather than raw signal: kinds, what is kept per kind, suggested periods (old tasks 3, 5)
- [ ] X2. A sanitizer and a hostile-content corpus: imported text is other people's mail, and in `@knowledge` it reaches the chat model (old tasks 4, 11)
- [ ] X3. Retention of its own, different from mind's: expiry per kind, and what happens when a signal is deleted in mind (old task 5)
- [ ] X4. Keyword search (FTS5 or LanceDB full-text) as the baseline, and a record of where it fails, which is the reason for vectors (old task 15)
- [ ] X5. A labelled retrieval evaluation, with keyword search as the baseline (old task 19)
- [ ] X6. Conversational retrieval: a pronoun from an earlier turn is not resolved today
- [ ] X7. Notes, tags, and editing of imported signals
- [ ] X8. Inventory the metadata each source keeps (IP, headers, attachments), and which of it to import (old task 2, Q4)
- [ ] X9. Review and approval of what becomes knowledge, and Markdown files in git as the operator's source of truth, if that decision (HANDOFF item 3) still stands. Today the store is LanceDB, derived from the stream, which differs from it
- [ ] X10. Decide the vector store for the long run: LanceDB now; the README says switching to pgvector is a re-index (old task 16)

## Where this stands against the original tasks

| Original task | Now |
| --- | --- |
| 1, 1a. Open questions and design session | Superseded: built first as a trial; revisit with X9 and S5 |
| 2. Metadata inventory | X8 |
| 3. Policy loader and selector | X1 |
| 4. Sanitizer and corpus | X2, S9 |
| 5. Entry store: render, parse, merge, expiry | X1, X3 (the store is LanceDB, not Markdown) |
| 6. Migration for pending candidates and cursor | Not needed in mind: the extension keeps its own cursor |
| 7, 8. Extraction in mind, run from the learning loops | Dropped: extraction is the extension's, and its model calls are its own |
| 9. Routes in mind: list, accept, reject, edit | Dropped for the same reason. `/stream` is the interface |
| 10. Knowledge view | Built as the extension's sidebar and search |
| 11. Injection corpus for extraction | X2 |
| 12. Docs and policy steering | S3, S4 |
| 13. Eval for kind selection and summaries | X5 |
| 14. Deterministic known-sender lookup | S7 |
| 15. Keyword search baseline | X4 |
| 16. Decide embeddings and questions | Decided by building: local embeddings and chat exist. The `DIRECTION.md` amendment for them is still to record (X10, S3) |
| 17. Local embeddings and exact vector search | Built in the extension (LanceDB nearest-neighbour search over local embeddings) |
| 18. On-request Q&A with citations | Built: `@knowledge` |
| 19. Retrieval evaluation | X5 |
