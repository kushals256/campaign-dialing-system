/**
 * Core domain types for the campaign dialing system.
 *
 * These types are pure data. All the tricky behaviour lives in the engine
 * (core/CampaignRunner) and the pure transition helpers (domain/transitions),
 * which keeps the data model easy to read and serialise over the API/SSE.
 */

/** The four possible results of a (mocked) phone call. */
export type CallOutcome = "answered" | "busy" | "no-answer" | "failed";

/** Where a single contact is in its dialing lifecycle. */
export type ContactStatus =
  | "pending" // waiting to be dialed
  | "dialing" // a call is currently in flight (counts against concurrency)
  | "retryScheduled" // last attempt failed; waiting for the retry delay to elapse
  | "completed" // answered; terminal success
  | "failed"; // exhausted all attempts; terminal failure

/** Where a campaign is in its overall lifecycle. */
export type CampaignStatus =
  | "created" // built but never started
  | "running" // actively placing calls
  | "paused" // no new calls; in-flight calls finish
  | "stopped" // terminal; stopped by a user
  | "completed"; // terminal; every contact reached a final state on its own

export interface CampaignConfig {
  /** Max number of calls allowed in flight at once. The hard invariant. */
  maxConcurrency: number;
  /** Max number of attempts per contact before it is marked failed. */
  maxAttempts: number;
  /** Delay before a failed contact becomes eligible to be dialed again. */
  retryDelayMs: number;
  /** Lower/upper bound of a (random) mock call duration, in ms. */
  minCallMs: number;
  maxCallMs: number;
}

/** A single recorded call attempt for a contact. */
export interface CallAttempt {
  /** 1-based attempt number. */
  attempt: number;
  outcome: CallOutcome;
  /** Epoch ms when the call started / ended (virtual time in tests). */
  startedAt: number;
  endedAt: number;
  durationMs: number;
}

export interface Contact {
  id: string;
  name: string;
  phone: string;
  status: ContactStatus;
  /** How many call attempts have been made so far. */
  attempts: number;
  /** Result of the most recent attempt, if any. */
  lastOutcome?: CallOutcome;
  /** Epoch ms after which a retryScheduled contact may be dialed again. */
  nextRetryAt?: number;
  /** Full chronological log of every attempt made for this contact. */
  history: CallAttempt[];
}

export interface Campaign {
  id: string;
  name: string;
  status: CampaignStatus;
  config: CampaignConfig;
  contacts: Contact[];
  createdAt: number;
}

/** Aggregate counts derived from a campaign's contacts. */
export interface CampaignStats {
  total: number;
  pending: number;
  inProgress: number; // dialing
  completed: number; // answered
  failed: number; // out of retries
  retriesPending: number; // retryScheduled
}

/** What we send to clients (REST responses and SSE frames). */
export interface CampaignSnapshot {
  campaign: Campaign;
  stats: CampaignStats;
}

export const DEFAULT_CONFIG: CampaignConfig = {
  maxConcurrency: 3,
  maxAttempts: 3,
  retryDelayMs: 5000,
  minCallMs: 500,
  maxCallMs: 3000,
};
