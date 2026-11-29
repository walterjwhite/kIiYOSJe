/**
 * The state one ingest() run carries between its phases. ingest.ts owns the
 * order; ingest-phases.ts owns what each phase reads and writes. Fields are
 * mutable on purpose: later phases see what earlier ones decided.
 */

import type { Commitment, Db, logger, NewSignal, SignalDisposition } from "@mind/core";
import type { AdapterRegistry } from "./adapter-registry.js";
import type { ClassifierOutput } from "./classify.js";
import type { GroundedDeadline } from "./deadlines.js";
import type { InjectionFinding } from "./injection.js";
import type { LinkOutput } from "./link.js";
import type { MatchResult } from "./match.js";
import type { ModelTrace } from "./model.js";

export interface IngestOverrides {
  /** Skip the real classifier call and use this result instead. For tests and demo data. */
  classifierOutput?: ClassifierOutput;
  /** Skip the real drafter call and use this body instead (still subject to the same send gates). */
  draftBody?: string | null;
  /** Skip the real transform call and use this value instead. For tests and demo data. */
  transformedSummary?: string | null;
  /** Skip the real auto-link call and use this result instead. For tests. */
  linkOutput?: LinkOutput | null;
  /**
   * Process a signal that was held because the model was unavailable
   * (deferral.ts). The signal row already exists; this run fills it in instead of
   * inserting a second one. `attempt` is how many tries it has had so far.
   */
  resume?: { signalId: string; attempt: number };
}

export interface IngestResult {
  disposition: SignalDisposition | "duplicate";
  signalId: string | null;
  thoughtId: string | null;
  actionId: string | null;
  reason: string;
}

export type PipelineLogger = typeof logger;

export interface IngestContext {
  readonly db: Db;
  readonly adapters: AdapterRegistry;
  readonly signal: NewSignal;
  readonly overrides: IngestOverrides | undefined;
  readonly key: string;
  readonly signalId: string;
  readonly normalizedBody: string;
  readonly wasForwarded: boolean;
  readonly hadDisclaimer: boolean;
  readonly now: string;
  readonly startedAt: number;
  readonly log: PipelineLogger;
  readonly aiOn: boolean;
  readonly aiCalls: ModelTrace[];
  readonly aiSkipped: Record<string, string>;
  readonly learningIds: { classify: string[]; draft: string[] };
  readonly match: MatchResult | null;
  readonly charterText: string;
  readonly replyAnsweredThread: string | null;

  // Phase outputs.
  classifierOut: ClassifierOutput;
  injection: InjectionFinding | null;
  deadline: GroundedDeadline;
  escalateBy: string | null;
  transformedSummary: string | null;
  sensitive: string[];
  commitment: Commitment | null;
  commitmentThoughtId: string | null;
  commitmentEvent: { kind: string; payload: Record<string, unknown> } | null;
  disposition: SignalDisposition;
  disputed: boolean;
  shouldSend: boolean;
  sendGates: { gates: unknown; blockedBy: readonly string[] } | null;
  reason: string;
  thoughtId: string | null;
  actionId: string | null;
}
