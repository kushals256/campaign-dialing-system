import type { Campaign } from "../domain/types.js";
import type { CampaignRepository } from "./CampaignRepository.js";

/** In-memory campaign store backed by a Map. Resets when the process restarts. */
export class MemoryCampaignRepository implements CampaignRepository {
  private readonly campaigns = new Map<string, Campaign>();

  createCampaign(campaign: Campaign): Campaign {
    this.campaigns.set(campaign.id, campaign);
    return campaign;
  }

  getCampaign(id: string): Campaign | undefined {
    return this.campaigns.get(id);
  }

  updateCampaign(campaign: Campaign): void {
    this.campaigns.set(campaign.id, campaign);
  }

  listCampaigns(): Campaign[] {
    return [...this.campaigns.values()].sort(
      (a, b) => a.createdAt - b.createdAt,
    );
  }
}
