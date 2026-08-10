import type { Campaign, Contact } from "../domain/types.js";
import { applyOutcome, isActive, isReadyToDial } from "../domain/transitions.js";
import type { Scheduler, TimerHandle } from "./scheduler.js";
import type { MockCall } from "./mockCall.js";

export interface RunnerDeps {
  mockCall: MockCall;
  scheduler: Scheduler;
  /** Called after every state change so the outside world can persist/broadcast. */
  onChange: (campaign: Campaign) => void;
}

/**
 * Drives a single campaign. Owns the concurrency invariant, retry scheduling,
 * lifecycle transitions and auto-completion.
 *
 * Concurrency correctness (the crux):
 * -----------------------------------
 * Node runs on a single-threaded event loop, so a *synchronous* stretch of code
 * cannot be interrupted. `tick()` reads and increments `inFlight` synchronously
 * before launching each (un-awaited) call, so two calls can never grab the same
 * slot and `inFlight` can never exceed `maxConcurrency`. Every place that could
 * free a slot (a call finishing, a retry becoming ready, resume) simply calls
 * `tick()` again to top the campaign back up.
 */
export class CampaignRunner {
  private inFlight = 0;
  private readonly retryTimers = new Set<TimerHandle>();

  constructor(
    private readonly campaign: Campaign,
    private readonly deps: RunnerDeps,
  ) {}

  // ---- Lifecycle controls -------------------------------------------------

  start(): void {
    if (this.campaign.status === "created" || this.campaign.status === "paused") {
      this.campaign.status = "running";
      this.emit();
      this.tick();
    }
  }

  pause(): void {
    if (this.campaign.status === "running") {
      this.campaign.status = "paused";
      this.emit();
      // In-flight calls are intentionally left to run to completion.
    }
  }

  resume(): void {
    if (this.campaign.status === "paused") {
      this.campaign.status = "running";
      this.emit();
      this.tick();
    }
  }

  stop(): void {
    if (this.campaign.status === "stopped" || this.campaign.status === "completed") {
      return;
    }
    this.campaign.status = "stopped";
    // Cancel pending retries; in-flight calls still run to completion but will
    // not schedule further work once the campaign is terminal.
    for (const handle of this.retryTimers) {
      this.deps.scheduler.clearTimeout(handle);
    }
    this.retryTimers.clear();
    this.emit();
  }

  // ---- Core scheduling loop ----------------------------------------------

  /**
   * Fill every free concurrency slot with a ready contact. This whole method is
   * synchronous up to each `void this.execute(...)` call, which is what upholds
   * the concurrency invariant.
   */
  private tick(): void {
    if (this.campaign.status !== "running") return;

    const { maxConcurrency } = this.campaign.config;
    while (this.inFlight < maxConcurrency) {
      const contact = this.pickReady();
      if (!contact) break;

      contact.status = "dialing";
      this.inFlight++; // reserved synchronously, before any await
      this.emit();
      void this.execute(contact);
    }

    this.maybeComplete();
  }

  private pickReady(): Contact | undefined {
    const now = this.deps.scheduler.now();
    return this.campaign.contacts.find((c) => isReadyToDial(c, now));
  }

  private async execute(contact: Contact): Promise<void> {
    const startedAt = this.deps.scheduler.now();
    const attemptNumber = contact.attempts + 1;

    let outcome;
    try {
      outcome = await this.deps.mockCall(contact, this.campaign.config);
    } catch {
      // A thrown mock call is treated as a failed attempt.
      outcome = "failed" as const;
    }

    this.inFlight--; // slot released

    const endedAt = this.deps.scheduler.now();
    const updated = applyOutcome(
      contact,
      outcome,
      this.campaign.config,
      endedAt,
    );
    // History is additive: append this attempt to the contact's log.
    updated.history = [
      ...contact.history,
      {
        attempt: attemptNumber,
        outcome,
        startedAt,
        endedAt,
        durationMs: endedAt - startedAt,
      },
    ];
    Object.assign(contact, updated);
    this.emit();

    // Only schedule further work while the campaign is still active. If it was
    // paused/stopped mid-call, we record the outcome but do not create timers.
    if (
      contact.status === "retryScheduled" &&
      (this.campaign.status === "running" || this.campaign.status === "paused")
    ) {
      this.scheduleRetry(contact);
    }

    this.tick();
  }

  private scheduleRetry(contact: Contact): void {
    const delay = Math.max(
      0,
      (contact.nextRetryAt ?? 0) - this.deps.scheduler.now(),
    );
    const handle = this.deps.scheduler.setTimeout(() => {
      this.retryTimers.delete(handle);
      // The delay elapsed: make the contact dialable again and top up.
      if (contact.status === "retryScheduled") {
        contact.status = "pending";
        this.emit();
        this.tick();
      }
    }, delay);
    this.retryTimers.add(handle);
  }

  /** Auto-complete once no contact has any work left. */
  private maybeComplete(): void {
    if (this.campaign.status !== "running") return;
    if (this.inFlight > 0) return;
    if (this.campaign.contacts.some(isActive)) return;

    this.campaign.status = "completed";
    this.emit();
  }

  private emit(): void {
    this.deps.onChange(this.campaign);
  }
}
