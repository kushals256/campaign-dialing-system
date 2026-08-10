import { describe, it, expect } from "vitest";
import { CampaignRunner } from "./CampaignRunner.js";
import { FakeScheduler } from "../testing/FakeScheduler.js";
import { computeStats } from "../domain/transitions.js";
import type {
  Campaign,
  CampaignConfig,
  CallOutcome,
  Contact,
} from "../domain/types.js";

function makeCampaign(n: number, config: CampaignConfig): Campaign {
  const contacts: Contact[] = Array.from({ length: n }, (_, i) => ({
    id: `c${i}`,
    name: `Contact ${i}`,
    phone: `555-${String(i).padStart(4, "0")}`,
    status: "pending",
    attempts: 0,
    history: [],
  }));
  return {
    id: "camp",
    name: "Test campaign",
    status: "created",
    config,
    contacts,
    createdAt: 0,
  };
}

const baseConfig: CampaignConfig = {
  maxConcurrency: 3,
  maxAttempts: 3,
  retryDelayMs: 1000,
  minCallMs: 0,
  maxCallMs: 0,
};

describe("CampaignRunner - concurrency invariant", () => {
  it("never exceeds maxConcurrency across many contacts and varied durations", async () => {
    const scheduler = new FakeScheduler();
    const config = { ...baseConfig, maxConcurrency: 3 };
    const campaign = makeCampaign(25, config);

    let active = 0;
    let maxObserved = 0;
    const durations = [40, 120, 80, 200, 60, 10];
    let callIndex = 0;

    const mockCall = (): Promise<CallOutcome> => {
      active++;
      maxObserved = Math.max(maxObserved, active);
      const duration = durations[callIndex++ % durations.length]!;
      return new Promise<CallOutcome>((resolve) => {
        scheduler.setTimeout(() => {
          active--;
          resolve("answered");
        }, duration);
      });
    };

    const runner = new CampaignRunner(campaign, {
      mockCall,
      scheduler,
      onChange: () => {},
    });

    runner.start();
    await scheduler.advance(100_000);

    expect(maxObserved).toBeLessThanOrEqual(config.maxConcurrency);
    expect(maxObserved).toBe(config.maxConcurrency); // it does saturate the limit
    const stats = computeStats(campaign);
    expect(stats.completed).toBe(25);
    expect(campaign.status).toBe("completed");
  });

  it("respects a concurrency limit of 1 (fully serial)", async () => {
    const scheduler = new FakeScheduler();
    const campaign = makeCampaign(6, { ...baseConfig, maxConcurrency: 1 });

    let active = 0;
    let maxObserved = 0;
    const mockCall = (): Promise<CallOutcome> => {
      active++;
      maxObserved = Math.max(maxObserved, active);
      return new Promise<CallOutcome>((resolve) => {
        scheduler.setTimeout(() => {
          active--;
          resolve("answered");
        }, 50);
      });
    };

    const runner = new CampaignRunner(campaign, {
      mockCall,
      scheduler,
      onChange: () => {},
    });
    runner.start();
    await scheduler.advance(10_000);

    expect(maxObserved).toBe(1);
    expect(campaign.status).toBe("completed");
  });
});

describe("CampaignRunner - retries", () => {
  it("retries up to maxAttempts with the configured delay, then fails", async () => {
    const scheduler = new FakeScheduler();
    const config = { ...baseConfig, maxConcurrency: 1, maxAttempts: 3, retryDelayMs: 1000 };
    const campaign = makeCampaign(1, config);
    const contact = campaign.contacts[0]!;

    // Always busy: the contact should never succeed.
    const mockCall = (): Promise<CallOutcome> =>
      new Promise<CallOutcome>((resolve) => {
        scheduler.setTimeout(() => resolve("busy"), 0);
      });

    const runner = new CampaignRunner(campaign, {
      mockCall,
      scheduler,
      onChange: () => {},
    });

    runner.start();
    await scheduler.advance(0); // first attempt resolves
    expect(contact.attempts).toBe(1);
    expect(contact.status).toBe("retryScheduled");
    expect(contact.nextRetryAt).toBe(1000);

    // Not yet time for the retry.
    await scheduler.advance(999);
    expect(contact.attempts).toBe(1);
    expect(contact.status).toBe("retryScheduled");

    // Cross the retry boundary: second attempt happens.
    await scheduler.advance(1);
    expect(contact.attempts).toBe(2);
    expect(contact.status).toBe("retryScheduled");

    // Final attempt exhausts retries.
    await scheduler.advance(1000);
    expect(contact.attempts).toBe(3);
    expect(contact.status).toBe("failed");
    expect(campaign.status).toBe("completed");

    // History records every attempt in order.
    expect(contact.history).toHaveLength(3);
    expect(contact.history.map((h) => h.attempt)).toEqual([1, 2, 3]);
    expect(contact.history.every((h) => h.outcome === "busy")).toBe(true);
  });
});

describe("CampaignRunner - auto-completion", () => {
  it("completes when every contact is answered or exhausted", async () => {
    const scheduler = new FakeScheduler();
    const config = { ...baseConfig, maxConcurrency: 2, maxAttempts: 1 };
    const campaign = makeCampaign(4, config);

    // c0/c2 answer, c1/c3 fail immediately (maxAttempts=1 => no retries).
    const outcomeByCall: CallOutcome[] = ["answered", "failed", "answered", "failed"];
    let i = 0;
    const mockCall = (): Promise<CallOutcome> =>
      new Promise<CallOutcome>((resolve) => {
        const outcome = outcomeByCall[i++]!;
        scheduler.setTimeout(() => resolve(outcome), 10);
      });

    const runner = new CampaignRunner(campaign, {
      mockCall,
      scheduler,
      onChange: () => {},
    });

    runner.start();
    await scheduler.advance(1000);

    const stats = computeStats(campaign);
    expect(stats.completed).toBe(2);
    expect(stats.failed).toBe(2);
    expect(stats.total).toBe(4);
    expect(campaign.status).toBe("completed");
  });
});

describe("CampaignRunner - lifecycle", () => {
  const answerAfter = (scheduler: FakeScheduler, ms: number) => (): Promise<CallOutcome> =>
    new Promise<CallOutcome>((resolve) => {
      scheduler.setTimeout(() => resolve("answered"), ms);
    });

  it("pause stops new calls but lets in-flight calls finish; resume continues", async () => {
    const scheduler = new FakeScheduler();
    const config = { ...baseConfig, maxConcurrency: 2 };
    const campaign = makeCampaign(5, config);

    const runner = new CampaignRunner(campaign, {
      mockCall: answerAfter(scheduler, 100),
      scheduler,
      onChange: () => {},
    });

    runner.start();
    // Two calls in flight immediately.
    expect(computeStats(campaign).inProgress).toBe(2);

    runner.pause();
    expect(campaign.status).toBe("paused");
    expect(computeStats(campaign).inProgress).toBe(2); // still running
    expect(computeStats(campaign).pending).toBe(3);

    // Let the in-flight calls finish. No new calls should start while paused.
    await scheduler.advance(100);
    let stats = computeStats(campaign);
    expect(stats.completed).toBe(2);
    expect(stats.inProgress).toBe(0);
    expect(stats.pending).toBe(3);
    expect(campaign.status).toBe("paused");

    // Resume: the rest get dialed and the campaign completes.
    runner.resume();
    await scheduler.advance(1000);
    stats = computeStats(campaign);
    expect(stats.completed).toBe(5);
    expect(campaign.status).toBe("completed");
  });

  it("stop is terminal: no new calls, in-flight finish, never auto-completes", async () => {
    const scheduler = new FakeScheduler();
    const config = { ...baseConfig, maxConcurrency: 2 };
    const campaign = makeCampaign(5, config);

    const runner = new CampaignRunner(campaign, {
      mockCall: answerAfter(scheduler, 100),
      scheduler,
      onChange: () => {},
    });

    runner.start();
    runner.stop();
    expect(campaign.status).toBe("stopped");

    await scheduler.advance(5000);
    const stats = computeStats(campaign);
    expect(stats.completed).toBe(2); // the two that were already dialing
    expect(stats.pending).toBe(3); // never dialed
    expect(campaign.status).toBe("stopped"); // stays stopped, not completed
    expect(scheduler.pending).toBe(0);
  });
});
