import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { CampaignRunner } from "./CampaignRunner.js";
import { FakeScheduler } from "../testing/FakeScheduler.js";
import { isActive } from "../domain/transitions.js";
import type {
  Campaign,
  CampaignConfig,
  CallOutcome,
  Contact,
} from "../domain/types.js";

/**
 * Property-based ("fuzz") test of the concurrency engine.
 *
 * Rather than a few hand-picked scenarios, fast-check generates hundreds of
 * random campaign configurations and, for each, drives the campaign to
 * completion on a virtual clock while checking the core invariants:
 *
 *   1. In-flight calls NEVER exceed maxConcurrency.
 *   2. The campaign always terminates (auto-completes).
 *   3. Every contact ends in a terminal state.
 *   4. No contact exceeds maxAttempts.
 *   5. Each contact's recorded history is consistent with its attempts.
 *
 * Outcomes and durations are derived deterministically from a generated seed
 * and the (contact, attempt) indices, so any failing case is fully
 * reproducible and fast-check can shrink it to a minimal counterexample.
 */

// Deterministic, order-independent pseudo-random in [0, 1).
function hashUnit(seed: number, i: number, a: number): number {
  const x = Math.sin(seed * 374761393 + i * 668265263 + a * 2246822519) * 43758.5453;
  return x - Math.floor(x);
}

function outcomeFor(seed: number, i: number, a: number): CallOutcome {
  const r = hashUnit(seed, i, a);
  if (r < 0.5) return "answered";
  if (r < 0.7) return "busy";
  if (r < 0.9) return "no-answer";
  return "failed";
}

function makeCampaign(n: number, config: CampaignConfig): Campaign {
  const contacts: Contact[] = Array.from({ length: n }, (_, i) => ({
    id: `c${i}`,
    name: `Contact ${i}`,
    phone: `555-${i}`,
    status: "pending",
    attempts: 0,
    history: [],
  }));
  return {
    id: "camp",
    name: "prop",
    status: "created",
    config,
    contacts,
    createdAt: 0,
  };
}

describe("CampaignRunner - property/fuzz", () => {
  it("upholds all invariants across many random campaigns", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          numContacts: fc.integer({ min: 1, max: 30 }),
          maxConcurrency: fc.integer({ min: 1, max: 8 }),
          maxAttempts: fc.integer({ min: 1, max: 4 }),
          retryDelayMs: fc.integer({ min: 0, max: 1000 }),
          minCallMs: fc.integer({ min: 0, max: 200 }),
          callSpan: fc.integer({ min: 0, max: 300 }),
          seed: fc.integer({ min: 1, max: 1_000_000 }),
        }),
        async (params) => {
          const config: CampaignConfig = {
            maxConcurrency: params.maxConcurrency,
            maxAttempts: params.maxAttempts,
            retryDelayMs: params.retryDelayMs,
            minCallMs: params.minCallMs,
            maxCallMs: params.minCallMs + params.callSpan,
          };
          const campaign = makeCampaign(params.numContacts, config);
          const scheduler = new FakeScheduler();

          let active = 0;
          let maxObserved = 0;

          const mockCall = (contact: Contact): Promise<CallOutcome> => {
            active++;
            maxObserved = Math.max(maxObserved, active);
            // Invariant checked live, at the moment of peak concurrency.
            if (active > config.maxConcurrency) {
              throw new Error(
                `concurrency ${active} exceeded limit ${config.maxConcurrency}`,
              );
            }
            const i = Number(contact.id.slice(1));
            const a = contact.attempts; // 0-based index of this attempt
            const outcome = outcomeFor(params.seed, i, a);
            const duration =
              params.minCallMs +
              Math.floor(hashUnit(params.seed + 1, i, a) * (params.callSpan + 1));
            return new Promise<CallOutcome>((resolve) => {
              scheduler.setTimeout(() => {
                active--;
                resolve(outcome);
              }, duration);
            });
          };

          const runner = new CampaignRunner(campaign, {
            mockCall,
            scheduler,
            onChange: () => {},
          });

          runner.start();

          // Advance well past any possible remaining work. Everything is
          // bounded, so a single large advance drains all timers.
          const upperBound =
            params.numContacts *
              params.maxAttempts *
              (config.maxCallMs + params.retryDelayMs + 1) +
            1000;
          await scheduler.advance(upperBound);

          // 1. Concurrency never exceeded (also guarded live above).
          expect(maxObserved).toBeLessThanOrEqual(config.maxConcurrency);

          // 2 & 3. Terminates with every contact in a terminal state.
          expect(campaign.status).toBe("completed");
          expect(campaign.contacts.some(isActive)).toBe(false);
          expect(scheduler.pending).toBe(0);

          for (const c of campaign.contacts) {
            // 4. Attempts respect the cap.
            expect(c.attempts).toBeLessThanOrEqual(config.maxAttempts);
            expect(c.attempts).toBeGreaterThanOrEqual(1);

            // 5. History is consistent with attempts and outcomes.
            expect(c.history).toHaveLength(c.attempts);
            expect(c.history.map((h) => h.attempt)).toEqual(
              c.history.map((_, idx) => idx + 1),
            );
            expect(c.lastOutcome).toBe(c.history[c.history.length - 1]!.outcome);

            // An answered contact is completed; otherwise it used all attempts.
            if (c.status === "completed") {
              expect(c.lastOutcome).toBe("answered");
            } else {
              expect(c.status).toBe("failed");
              expect(c.attempts).toBe(config.maxAttempts);
              expect(c.history.every((h) => h.outcome !== "answered")).toBe(true);
            }
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
