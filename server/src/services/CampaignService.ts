import { randomUUID } from "node:crypto";
import type {
  Campaign,
  CampaignConfig,
  CampaignSnapshot,
  Contact,
} from "../domain/types.js";
import { DEFAULT_CONFIG } from "../domain/types.js";
import { computeStats } from "../domain/transitions.js";
import { CampaignRunner } from "../core/CampaignRunner.js";
import type { Scheduler } from "../core/scheduler.js";
import type { MockCall } from "../core/mockCall.js";
import type { CampaignRepository } from "./CampaignRepository.js";

export interface CreateContactInput {
  name: string;
  phone: string;
}

export interface CreateCampaignInput {
  name: string;
  contacts: CreateContactInput[];
  config?: Partial<CampaignConfig>;
}

export class ValidationError extends Error {}
export class NotFoundError extends Error {}

type SnapshotListener = (snapshot: CampaignSnapshot) => void;

/**
 * Orchestrates campaigns: creation, lifecycle control, querying and change
 * notifications. This is the only thing the API talks to.
 *
 * It wires each CampaignRunner's `onChange` to (a) persist via the repository
 * and (b) broadcast a snapshot to subscribers. Because `onChange` returns void
 * and is never awaited by the engine, persistence stays entirely outside the
 * concurrency-critical path.
 */
export class CampaignService {
  private readonly runners = new Map<string, CampaignRunner>();
  private readonly listeners = new Map<string, Set<SnapshotListener>>();

  constructor(
    private readonly repo: CampaignRepository,
    private readonly scheduler: Scheduler,
    private readonly mockCall: MockCall,
  ) {}

  createCampaign(input: CreateCampaignInput): CampaignSnapshot {
    const name = input.name?.trim();
    if (!name) throw new ValidationError("Campaign name is required");
    if (!Array.isArray(input.contacts) || input.contacts.length === 0) {
      throw new ValidationError("At least one contact is required");
    }

    const config = this.buildConfig(input.config);
    const contacts: Contact[] = input.contacts.map((c) => {
      const contactName = c.name?.trim();
      const phone = c.phone?.trim();
      if (!contactName || !phone) {
        throw new ValidationError("Each contact needs a name and phone");
      }
      return {
        id: randomUUID(),
        name: contactName,
        phone,
        status: "pending",
        attempts: 0,
        history: [],
      };
    });

    const campaign: Campaign = {
      id: randomUUID(),
      name,
      status: "created",
      config,
      contacts,
      createdAt: Date.now(),
    };

    this.repo.createCampaign(campaign);
    return this.toSnapshot(campaign);
  }

  listCampaigns(): CampaignSnapshot[] {
    return this.repo.listCampaigns().map((c) => this.toSnapshot(c));
  }

  getSnapshot(id: string): CampaignSnapshot {
    return this.toSnapshot(this.requireCampaign(id));
  }

  start(id: string): CampaignSnapshot {
    this.ensureRunner(id).start();
    return this.getSnapshot(id);
  }

  pause(id: string): CampaignSnapshot {
    this.ensureRunner(id).pause();
    return this.getSnapshot(id);
  }

  resume(id: string): CampaignSnapshot {
    this.ensureRunner(id).resume();
    return this.getSnapshot(id);
  }

  stop(id: string): CampaignSnapshot {
    this.ensureRunner(id).stop();
    return this.getSnapshot(id);
  }

  /** Subscribe to live snapshots for a campaign. Returns an unsubscribe fn. */
  subscribe(id: string, listener: SnapshotListener): () => void {
    this.requireCampaign(id);
    let set = this.listeners.get(id);
    if (!set) {
      set = new Set();
      this.listeners.set(id, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }

  private ensureRunner(id: string): CampaignRunner {
    let runner = this.runners.get(id);
    if (runner) return runner;

    const campaign = this.requireCampaign(id);
    runner = new CampaignRunner(campaign, {
      mockCall: this.mockCall,
      scheduler: this.scheduler,
      onChange: (c) => {
        this.repo.updateCampaign(c);
        this.broadcast(c);
      },
    });
    this.runners.set(id, runner);
    return runner;
  }

  private broadcast(campaign: Campaign): void {
    const set = this.listeners.get(campaign.id);
    if (!set || set.size === 0) return;
    const snapshot = this.toSnapshot(campaign);
    for (const listener of set) listener(snapshot);
  }

  private toSnapshot(campaign: Campaign): CampaignSnapshot {
    return { campaign, stats: computeStats(campaign) };
  }

  private requireCampaign(id: string): Campaign {
    const campaign = this.repo.getCampaign(id);
    if (!campaign) throw new NotFoundError(`Campaign ${id} not found`);
    return campaign;
  }

  private buildConfig(partial?: Partial<CampaignConfig>): CampaignConfig {
    const config = { ...DEFAULT_CONFIG, ...partial };
    const positiveInts: (keyof CampaignConfig)[] = [
      "maxConcurrency",
      "maxAttempts",
    ];
    for (const key of positiveInts) {
      if (!Number.isInteger(config[key]) || config[key] < 1) {
        throw new ValidationError(`${key} must be a positive integer`);
      }
    }
    if (config.retryDelayMs < 0 || config.minCallMs < 0 || config.maxCallMs < 0) {
      throw new ValidationError("Timing values must be non-negative");
    }
    if (config.maxCallMs < config.minCallMs) {
      throw new ValidationError("maxCallMs must be >= minCallMs");
    }
    return config;
  }
}
