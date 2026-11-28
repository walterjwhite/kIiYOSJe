/**
 * Prompt versions. Bump one whenever its prompt text or structure changes, so a
 * change in results can be traced to a change in the prompt. Both are recorded on
 * every `signal.processed` event (`ai-quality.md`). The link prompt keeps its own
 * constant in link.ts.
 *
 * Classify: 1 before versions were recorded. 2: the message is in <message> tags
 * with a rule that it is data, and the operator's sensitive topic names are listed.
 * 3: the model also returns a category (action, meeting, news, newsletter, advert, other).
 * 4: when the injection check is on, the model also returns injectionSuspected.
 * 5: sensitive topics are tagged only when the message involves the topic's
 *    substance, not routine mentions (issue #24 — payments were tagged financial).
 * Draft: 1 before versions. 2: the message is in <message> tags with the same rule.
 */
export const CLASSIFY_PROMPT_VERSION = 5;
export const DRAFT_PROMPT_VERSION = 2;

/** The prompt that drafts a learning from the operator's corrections. 1: data tags and rule, 600 characters. */
export const LEARNING_NOTE_PROMPT_VERSION = 1;

/** The prompt that reads a reply in a goal conversation (conversation.ts). 1: data tags, numbered questions. */
export const CONVERSATION_PROMPT_VERSION = 1;

/**
 * The fixed texts mind sends without a model: the numbered questions (`askMessage`) and the
 * conversation's closing message. 1: as first written.
 */
export const ASK_TEMPLATE_VERSION = 1;

/** The digest summary prompt. 1: two sentences, data tags and rule, the operator interests. */
export const DIGEST_PROMPT_VERSION = 1;
