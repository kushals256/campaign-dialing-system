import type {
  Campaign,
  CampaignConfig,
  CampaignStats,
  Contact,
  CallOutcome,
} from "./types.js";

/**
 * Pure state-transition logic. No timers, no I/O, no randomness.
 *
 * Given a contact that just finished a call attempt, compute its next state.
 * Keeping this pure is what makes the retry/attempt rules trivially testable
 * in isolation from the concurrency engine.
 */
export function applyOutcome(
  contact: Contact,
  outcome: CallOutcome,
  config: CampaignConfig,
  now: number,
): Contact {
  const attempts = contact.attempts + 1;

  // Answered is the only success: terminal, no more calls.
  if (outcome === "answered") {
    return {
      ...contact,
      status: "completed",
      attempts,
      lastOutcome: outcome,
      nextRetryAt: undefined,
    };
  }

  // Out of attempts -> terminal failure.
  if (attempts >= config.maxAttempts) {
    return {
      ...contact,
      status: "failed",
      attempts,
      lastOutcome: outcome,
      nextRetryAt: undefined,
    };
  }

  // Otherwise schedule a retry after the configured delay.
  return {
    ...contact,
    status: "retryScheduled",
    attempts,
    lastOutcome: outcome,
    nextRetryAt: now + config.retryDelayMs,
  };
}

/** True if a contact still has work left (is not in a terminal state). */
export function isActive(contact: Contact): boolean {
  return (
    contact.status === "pending" ||
    contact.status === "dialing" ||
    contact.status === "retryScheduled"
  );
}

/** True if a contact is eligible to be dialed right now. */
export function isReadyToDial(contact: Contact, now: number): boolean {
  if (contact.status === "pending") return true;
  if (contact.status === "retryScheduled") {
    return (contact.nextRetryAt ?? 0) <= now;
  }
  return false;
}

/** Derive the visible per-campaign stats from its contacts. */
export function computeStats(campaign: Campaign): CampaignStats {
  const stats: CampaignStats = {
    total: campaign.contacts.length,
    pending: 0,
    inProgress: 0,
    completed: 0,
    failed: 0,
    retriesPending: 0,
  };
  for (const c of campaign.contacts) {
    switch (c.status) {
      case "pending":
        stats.pending++;
        break;
      case "dialing":
        stats.inProgress++;
        break;
      case "completed":
        stats.completed++;
        break;
      case "failed":
        stats.failed++;
        break;
      case "retryScheduled":
        stats.retriesPending++;
        break;
    }
  }
  return stats;
}
