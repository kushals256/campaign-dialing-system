import { describe, it, expect } from "vitest";
import { applyOutcome, computeStats, isReadyToDial } from "./transitions.js";
import type { Campaign, CampaignConfig, Contact } from "./types.js";

const config: CampaignConfig = {
  maxConcurrency: 2,
  maxAttempts: 3,
  retryDelayMs: 1000,
  minCallMs: 0,
  maxCallMs: 0,
};

function contact(overrides: Partial<Contact> = {}): Contact {
  return {
    id: "c1",
    name: "Ada",
    phone: "555-0100",
    status: "dialing",
    attempts: 0,
    history: [],
    ...overrides,
  };
}

describe("applyOutcome", () => {
  it("marks answered contacts completed regardless of attempts", () => {
    const next = applyOutcome(contact({ attempts: 0 }), "answered", config, 100);
    expect(next.status).toBe("completed");
    expect(next.attempts).toBe(1);
    expect(next.nextRetryAt).toBeUndefined();
  });

  it("schedules a retry when attempts remain", () => {
    const next = applyOutcome(contact({ attempts: 0 }), "busy", config, 100);
    expect(next.status).toBe("retryScheduled");
    expect(next.attempts).toBe(1);
    expect(next.nextRetryAt).toBe(100 + config.retryDelayMs);
  });

  it("fails a contact on the final attempt", () => {
    // attempts=2, this is the 3rd (== maxAttempts) -> failed
    const next = applyOutcome(contact({ attempts: 2 }), "no-answer", config, 100);
    expect(next.status).toBe("failed");
    expect(next.attempts).toBe(3);
    expect(next.nextRetryAt).toBeUndefined();
  });

  it("treats every non-answered outcome as retryable", () => {
    for (const outcome of ["busy", "no-answer", "failed"] as const) {
      const next = applyOutcome(contact({ attempts: 0 }), outcome, config, 0);
      expect(next.status).toBe("retryScheduled");
      expect(next.lastOutcome).toBe(outcome);
    }
  });
});

describe("isReadyToDial", () => {
  it("is true for pending contacts", () => {
    expect(isReadyToDial(contact({ status: "pending" }), 0)).toBe(true);
  });

  it("is true for retryScheduled only once the delay has elapsed", () => {
    const c = contact({ status: "retryScheduled", nextRetryAt: 1000 });
    expect(isReadyToDial(c, 999)).toBe(false);
    expect(isReadyToDial(c, 1000)).toBe(true);
  });

  it("is false for terminal states", () => {
    expect(isReadyToDial(contact({ status: "completed" }), 9999)).toBe(false);
    expect(isReadyToDial(contact({ status: "failed" }), 9999)).toBe(false);
  });
});

describe("computeStats", () => {
  it("counts contacts by status", () => {
    const campaign: Campaign = {
      id: "x",
      name: "Test",
      status: "running",
      config,
      createdAt: 0,
      contacts: [
        contact({ id: "1", status: "pending" }),
        contact({ id: "2", status: "dialing" }),
        contact({ id: "3", status: "completed" }),
        contact({ id: "4", status: "failed" }),
        contact({ id: "5", status: "retryScheduled" }),
        contact({ id: "6", status: "retryScheduled" }),
      ],
    };
    expect(computeStats(campaign)).toEqual({
      total: 6,
      pending: 1,
      inProgress: 1,
      completed: 1,
      failed: 1,
      retriesPending: 2,
    });
  });
});
