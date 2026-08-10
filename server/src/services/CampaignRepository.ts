import type { Campaign } from "../domain/types.js";

/**
 * Persistence boundary for campaigns.
 *
 * The engine and API depend only on this interface, never on a concrete store.
 * Today the only implementation is in-memory (MemoryCampaignRepository); a
 * SqliteCampaignRepository could be dropped in later without touching any
 * scheduling logic. See APPROACH.md for the rationale.
 */
export interface CampaignRepository {
  createCampaign(campaign: Campaign): Campaign;
  getCampaign(id: string): Campaign | undefined;
  updateCampaign(campaign: Campaign): void;
  listCampaigns(): Campaign[];
}
