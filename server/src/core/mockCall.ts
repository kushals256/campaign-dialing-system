import type { CallOutcome, CampaignConfig, Contact } from "../domain/types.js";
import type { Scheduler } from "./scheduler.js";

/**
 * A mock dialer: given a contact, "call" them by waiting a random duration and
 * then returning a random outcome. No real telephony.
 *
 * The engine depends on this as an injected function so tests can swap in a
 * deterministic version. This production implementation uses the injected
 * Scheduler for its delay so that even the "real" dialer runs on virtual time
 * in tests if desired.
 */
export type MockCall = (
  contact: Contact,
  config: CampaignConfig,
) => Promise<CallOutcome>;

// Weighted so campaigns actually make progress: answered is the most common.
const OUTCOMES: { outcome: CallOutcome; weight: number }[] = [
  { outcome: "answered", weight: 0.5 },
  { outcome: "busy", weight: 0.2 },
  { outcome: "no-answer", weight: 0.2 },
  { outcome: "failed", weight: 0.1 },
];

function pickOutcome(rand: number): CallOutcome {
  let cumulative = 0;
  for (const { outcome, weight } of OUTCOMES) {
    cumulative += weight;
    if (rand < cumulative) return outcome;
  }
  return "answered";
}

export function createMockCall(
  scheduler: Scheduler,
  random: () => number = Math.random,
): MockCall {
  return (_contact, config) => {
    const span = Math.max(0, config.maxCallMs - config.minCallMs);
    const duration = config.minCallMs + Math.floor(random() * (span + 1));
    return new Promise<CallOutcome>((resolve) => {
      scheduler.setTimeout(() => resolve(pickOutcome(random())), duration);
    });
  };
}
