# Design — conversations

Status: built.

## Data

- `goal_conversations` (migration `0018_goal_conversations.sql`): thought (cascade),
  adapter, account, thread id, counterpart, anchor signal, `state`, `state_reason`,
  `agent_messages`, `last_message_at`, `expires_at`, times. Index on (adapter, thread id).
- `goal_questions.answered_by_action_id`: a reply the agent judged to answer a question,
  held until the carrying message is sent.
- `clarify.json`: `reviewBeforeSend`, `autoAcceptThreshold`, `trustWindow`,
  `maxAgentMessages`, `maxAutoPerDay`, `expireHours` (`packages/core/src/clarify-settings.ts`).

## Flow

1. `POST /thoughts/:id/questions/ask` creates the proposed action (as in `clarifications`)
   and `startConversation`.
2. When the action is sent or discarded, `actions.ts` calls `syncQuestionsForAction`, then
   `onConversationMessageSent` or `onConversationMessageDiscarded`. Sent: confirm pending
   answers, start the expiry clock, end the conversation when no question is still `asked`.
3. `ingest` calls `handleConversationReply` right after dedupe and normalize, before match.
   - `handled: false` (no conversation, or the reply is `other`): the normal pipeline runs.
   - `handled: true`: the conversation recorded the signal itself (linked to the goal),
     wrote its action and events, and `ingest` returns early with a `signal.conversation` event.
4. `handleConversationReply`:
   1. find the `auto` conversation for adapter, account, thread, and sender;
   2. `isClosingOnly` (deterministic), else `analyzeReply` (model, zod, delimited);
   3. `other`, unsure, error, or no model: `manual` and fall through;
   4. `closing`: record, `done`;
   5. `answer`: limit check, build the message (closing text, the model's follow-up when
      review is on, otherwise the open accepted questions), write a proposed action and the
      pending answers;
   6. automatic send only when every Requirement 4.2 condition holds.
5. `startConversationExpiry` (server start) ends overdue conversations every 10 minutes.

## Why free-form text needs review

The agent's only autonomous output is fixed text and the operator's own questions, so a
hostile reply cannot make the agent say something new on its own. A model-written follow-up
is useful, so it is allowed, but only where the operator reads it first.

## Tests

`conversation.test.ts` (closing phrases, hand-back cases, answers with review on, review
off with each gate, limits, take over, expiry, discarded first Ask), `conversation-ingest.test.ts`
(the seam in `ingest`), `conversation-routes.test.ts` (routes, settings, the trust
threshold), and extension host tests for the conversation box.

## Not yet covered

Injection corpus cases for replies (Requirement 8.3), a run against a real mailbox, and a
Settings panel host test for the new section.
