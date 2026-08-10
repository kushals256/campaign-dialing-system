// Mirrors the server's domain/types.ts (the shape sent over REST + SSE).

export type CallOutcome = "answered" | "busy" | "no-answer" | "failed";

export type ContactStatus =
  | "pending"
  | "dialing"
  | "retryScheduled"
  | "completed"
  | "failed";

export type CampaignStatus =
  | "created"
  | "running"
  | "paused"
  | "stopped"
  | "completed";

export interface CampaignConfig {
  maxConcurrency: number;
  maxAttempts: number;
  retryDelayMs: number;
  minCallMs: number;
  maxCallMs: number;
}

export interface CallAttempt {
  attempt: number;
  outcome: CallOutcome;
  startedAt: number;
  endedAt: number;
  durationMs: number;
}

export interface Contact {
  id: string;
  name: string;
  phone: string;
  status: ContactStatus;
  attempts: number;
  lastOutcome?: CallOutcome;
  nextRetryAt?: number;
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

export interface CampaignStats {
  total: number;
  pending: number;
  inProgress: number;
  completed: number;
  failed: number;
  retriesPending: number;
}

export interface CampaignSnapshot {
  campaign: Campaign;
  stats: CampaignStats;
}

export type LifecycleAction = "start" | "pause" | "resume" | "stop";
