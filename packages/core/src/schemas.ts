/**
 * Zod validators for config, LLM output, and HTTP API.
 */

import { z } from "zod";
import { EffortSchema, IMPACT_TAGS, ImpactTagSchema } from "./policies.js";

/** A malformed request or config value; the server reports it as 400. */
export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export const ScopeKindSchema = z.enum(["person", "project", "topic", "thread"]);
export const DirectionPostureSchema = z.enum(["absorb", "digest", "draft", "surface", "escalate"]);
export const DirectionAutonomySchema = z.enum(["observe", "draft", "send"]);
export const ThoughtStateSchema = z.enum([
  "seedling",
  "active",
  "goal",
  "disputed",
  "parked",
  "closed",
]);

export const DirectionGuardsSchema = z.object({
  maxPerThreadPerHour: z.number().int().positive().optional(),
  escalateOn: z.array(z.string()).optional(),
});

/**
 * A button the extension shows on signals matched by a direction. The kinds
 * are a closed set: a YAML file can pick one and configure it, but cannot
 * run commands or make requests.
 *   acknowledge: mark the signal reviewed and close its linked thought.
 *   openLink:    open a link found in the message in the operator's browser.
 *                `linkPrefix` is the exact https URL the link must start with;
 *                the button only appears when the message contains one.
 */
export const SignalActionSchema = z.discriminatedUnion("kind", [
  z.object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "use lowercase letters, digits and dashes"),
    label: z.string().min(1),
    kind: z.literal("acknowledge"),
  }),
  z.object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "use lowercase letters, digits and dashes"),
    label: z.string().min(1),
    kind: z.literal("openLink"),
    linkPrefix: z.string().refine((v) => {
      try {
        const u = new URL(v);
        return (
          u.protocol === "https:" && u.username === "" && u.password === "" && u.pathname.length > 1
        );
      } catch {
        return false;
      }
    }, "must be an https URL with a path, no credentials"),
    confirm: z.string().min(1).optional(),
  }),
]);

/**
 * What happens to a Direction's signals when the GitHub pull request or issue
 * they belong to closes (pr-resolution spec), or, for `on_absorb`, once the
 * Direction has absorbed an email. `trash` also acknowledges.
 */
export const ResolveRuleSchema = z.object({
  when: z.enum(["pr_closed", "pr_merged", "issue_closed", "on_absorb"]),
  do: z.enum(["acknowledge", "trash"]),
});
export type ResolveRule = z.infer<typeof ResolveRuleSchema>;

export const DirectionConfigSchema = z.preprocess(
  (raw) => {
    // "standard" is the field's internal/DB name, kept for backward
    // compatibility with every existing directions/*.yaml file. "guidance"
    // is the clearer name going forward — it's what the field actually is:
    // guidance for how to recognize and respond, not a formal standard.
    // Either key works in YAML; "standard" still wins if both are present,
    // so nothing silently changes for a file that already has one.
    if (raw && typeof raw === "object" && "guidance" in raw && !("standard" in raw)) {
      const { guidance, ...rest } = raw as Record<string, unknown>;
      return { ...rest, standard: guidance };
    }
    return raw;
  },
  z.object({
    name: z.string().min(1),
    scope: z.object({
      kind: ScopeKindSchema,
      value: z.string().min(1),
    }),
    posture: DirectionPostureSchema,
    autonomy: DirectionAutonomySchema,
    confidenceMin: z.number().min(0).max(1).default(0.7),
    standard: z.string().min(1),
    guards: DirectionGuardsSchema.optional(),
    // How to recognize a match beyond the literal scope value, and how to
    // actually respond. Both optional for backward compatibility with
    // existing YAML files that only set scope/standard.
    matchPrompt: z.string().optional(),
    responsePrompt: z.string().optional(),
    // How to rewrite a matched signal's display summary — see
    // types.ts' DirectionConfig.transformPrompt for the full explanation.
    transformPrompt: z.string().optional(),
    // Buttons shown on matched signals in the extension. See SignalActionSchema.
    signalActions: z
      .array(SignalActionSchema)
      .refine((a) => new Set(a.map((x) => x.id)).size === a.length, "action ids must be unique")
      .optional(),
    // Read from the file when a pull request or issue closes; see ResolveRuleSchema.
    resolve: z.array(ResolveRuleSchema).max(10).optional(),
    // Operator-declared stakes ceilings (policies-effectors spec). The
    // classifier never sets these; every tag caps autonomy at draft and
    // `irreversible` makes irreversible capabilities unreachable.
    impact: z.array(ImpactTagSchema).max(IMPACT_TAGS.length).optional(),
    // Effector ids this Direction may run. Bound only through here — no
    // route, signal, or adapter invokes an effector directly.
    effectors: z.array(z.string().min(1)).max(10).optional(),
    // Effort this Direction requests for its actions (policies-effectors
    // spec). A request, not a grant: the governing policy's `maxEffort`
    // ceiling clamps it down. Inert until the runner maps it to knobs.
    effort: EffortSchema.optional(),
  }),
);

// PATCH /directions/:id — editable fields, all optional.
export const UpdateDirectionRequestSchema = z.preprocess(
  (raw) => {
    if (raw && typeof raw === "object" && "guidance" in raw && !("standard" in raw)) {
      const { guidance, ...rest } = raw as Record<string, unknown>;
      return { ...rest, standard: guidance };
    }
    return raw;
  },
  z.object({
    name: z.string().min(1).optional(),
    enabled: z.boolean().optional(),
    posture: DirectionPostureSchema.optional(),
    autonomy: DirectionAutonomySchema.optional(),
    scopeKind: ScopeKindSchema.optional(),
    // Empty string is a legitimate value here: the system catch-all
    // direction uses scopeKind "topic" + scopeValue "" to mean "matches
    // everything" (see pipeline/fallback-direction.ts). Only reject the
    // field when it's missing, not when it's deliberately blank.
    scopeValue: z.string().optional(),
    confidenceMin: z.number().min(0).max(1).optional(),
    standard: z.string().min(1).optional(),
    matchPrompt: z.string().nullable().optional(),
    responsePrompt: z.string().nullable().optional(),
    transformPrompt: z.string().nullable().optional(),
  }),
);

// PATCH /signals/:id — currently only supports reclassification.
export const ReclassifySignalRequestSchema = z.object({
  directionId: z.string().min(1),
  reason: z.string().optional(),
});

// PUT /signals/:id/thought — link to an existing thought, or create a new
// one from a title if none is given. Distinct from reclassify (which
// corrects a wrong Direction match): this corrects or sets which larger
// item a signal belongs to.
export const LinkThoughtRequestSchema = z.union([
  z.object({ thoughtId: z.string().min(1) }),
  z.object({ title: z.string().min(1) }),
]);

// PUT /admin/notifications — the quiet period window (Foundations §6).
export const QuietPeriodConfigSchema = z.object({
  enabled: z.boolean(),
  days: z.array(z.number().int().min(0).max(6)),
  startHour: z.number().int().min(0).max(23),
  startMinute: z.number().int().min(0).max(59),
  endHour: z.number().int().min(0).max(23),
  endMinute: z.number().int().min(0).max(59),
});

// PUT /admin/display — which signal fields/attributes the extension shows.
export const DisplaySettingsSchema = z.object({
  showSubject: z.boolean(),
  showCc: z.boolean(),
  showBcc: z.boolean(),
  preferHtmlBody: z.boolean(),
});

// LLM classifier structured output schema
export const SignalKindSchema = z.enum([
  "question", // sender is asking for information or an answer
  "task", // sender is assigning or requesting work
  "acknowledgement", // sender confirming receipt or saying thanks
  "information", // sender providing info, no action expected
  "event", // a calendar occurrence, not a message
  "other",
]);

/** What a message is for, so adverts and newsletters can wait for the digest. */
export const CategorySchema = z.enum([
  "action",
  "meeting",
  "news",
  "newsletter",
  "advert",
  "other",
]);

export const ClassifierOutputSchema = z.object({
  confidence: z.number().min(0).max(1),
  intent: z.string(),
  signalKind: SignalKindSchema,
  urgency: z.enum(["low", "medium", "high"]),
  commitment: z.string().nullable(),
  /**
   * ISO-8601 datetime the promise is due, when `commitment` is set. Distinct
   * from escalateBy: a promise date is when I owe something, a reply deadline
   * is when an answer is expected. Optional so a model that omits it still
   * produces a valid classification (it falls back to escalateBy at ingest).
   */
  commitmentDueDate: z.string().datetime().nullable().default(null),
  /** ISO-8601 datetime by which a reply is expected, or null. */
  escalateBy: z.string().datetime().nullable(),
  sensitiveTopics: z.array(z.string()),
  /** Whether the system believes it can answer without human input. */
  answerable: z.boolean(),
  /** If answerable=false, what specifically needs human judgement. */
  answerBlocker: z.string().nullable(),
  /**
   * What the message is for. Optional in a model's answer: a missing category is
   * `other`, which is never filed to the digest.
   */
  category: CategorySchema.optional(),
  /**
   * True when the message text tries to instruct the assistant (override its rules, reveal its
   * prompt, send something, act for someone else). Only asked when the injection check is on.
   * A flagged message is held for the operator whatever else the model says.
   */
  injectionSuspected: z.boolean().optional(),
});

// HTTP request/response schemas
export const CreateThoughtRequestSchema = z.object({
  title: z.string().min(1),
  body: z.string(),
  directionId: z.string().nullable(),
  /** "goal" creates a Goal the operator is focusing on; the default is a seedling. */
  state: z.enum(["seedling", "goal"]).optional(),
  /** Makes the new Thought a sub-goal of this goal. The parent must exist and be a goal. */
  parentId: z.string().nullable().optional(),
});

/**
 * A planned block of time on an open goal. `startsAt`/`endsAt` are UTC ISO
 * datetimes; the route rejects an end that is not strictly after the start.
 */
export const CreateTimeBlockRequestSchema = z.object({
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  note: z.string().max(500).optional(),
});

export const UpdateThoughtRequestSchema = z.object({
  state: ThoughtStateSchema.optional(),
  nextAction: z.string().nullable().optional(),
  reviewAt: z.string().datetime().nullable().optional(),
  /** The deadline. A Goal outside focus resurfaces as it nears. Null clears it. */
  escalateBy: z.string().datetime().nullable().optional(),
  /** Renames the thought. */
  title: z.string().trim().min(1).optional(),
  /** A goal's description, written by the operator; Markdown by convention. Empty clears it. */
  body: z.string().max(20_000).optional(),
  /** Moves a goal under another goal, or to top level with null. */
  parentId: z.string().nullable().optional(),
});

// ── goal charters ───────────────────────────────────────────────────────────
// A charter asks at most three questions, then proposes a Direction. The cap
// is a constant the route enforces, not a sentence in a prompt: a model that
// keeps asking is refused by the server. See .kiro/specs/goal-charters.

/** Questions a charter may ask before it must propose something or stop. */
export const CHARTER_MAX_QUESTIONS = 3;
/** Hard ceiling on turns, so one charter cannot grow without bound. */
export const CHARTER_MAX_TURNS = 40;

export const CharterStatusSchema = z.enum(["collecting", "proposed", "accepted", "abandoned"]);
export const CharterTurnAuthorSchema = z.enum(["operator", "model"]);
export const CharterTurnKindSchema = z.enum(["question", "answer", "note"]);

// POST /thoughts/:id/charters/:charterId/turns — one turn. `model` turns are
// written by the server when it calls the model; accepting them here keeps the
// cap testable without a live provider, and the same validation applies either way.
export const AddCharterTurnRequestSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  author: CharterTurnAuthorSchema.default("operator"),
  kind: CharterTurnKindSchema.default("note"),
});

// POST /thoughts/:id/charters/:charterId/propose — the drafted Direction.
// Validated with the same schema a file would be, because it is destined to
// become one; `autonomy` is checked separately by the route.
export const ProposeCharterRequestSchema = z.object({
  draft: DirectionConfigSchema,
});

// POST /events/notes — an operator-written journal note. Distinct from the
// system audit log the rest of /events exposes: a note is free text, dated,
// never tied to a signal/direction/thought, and never generated — just
// something the operator chose to write down for their own later reading.
export const CreateJournalNoteRequestSchema = z.object({
  text: z.string().min(1),
});
// No writes to signals, thoughts, or actions: this answers "what would this
// Direction have caught", which is the question an author actually has.
//
// The id is in the body, not the path, because Direction ids contain slashes
// (`work/boss`, `system/catch-all`) — a path segment cannot carry one.
export const PreviewDirectionRequestSchema = z
  .object({
    /** An existing Direction, read from the database. */
    directionId: z.string().min(1).optional(),
    /**
     * A Direction that does not exist yet — a goal charter's draft. Matched in
     * memory against stored signals: no `directions` row and no file is written.
     */
    draft: DirectionConfigSchema.optional(),
    limit: z.number().int().min(1).max(200).optional(),
    since: z.string().datetime().optional(),
    /** Run the real classifier over the would-match samples (slow, capped at 10). */
    classify: z.boolean().optional(),
  })
  .refine((v) => (v.directionId === undefined) !== (v.draft === undefined), {
    message: "provide exactly one of directionId or draft",
    path: ["directionId"],
  });
